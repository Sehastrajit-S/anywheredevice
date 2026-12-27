import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ssh2 from 'ssh2';
import { WebSocket } from 'ws';

const TOKEN = 'test-token-test-token-test-token';
const HOOK_TOKEN = 'hook-token-hook-token-hook-token';
const newKey = () => ssh2.utils.generateKeyPairSync('ed25519').private;

// A small SSH server whose "shell" echoes what it receives.
function startSsh(hostKey, port = 0) {
  return new Promise((resolve) => {
    const server = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
      client.on('error', () => {});
      client.on('authentication', (ctx) => ctx.accept());
      client.on('ready', () => client.on('session', (accept) => {
        const session = accept();
        session.on('pty', (ok) => ok());
        session.on('exec', (ok, _reject, info) => {
          const stream = ok();
          const sessions = [{ id: '11111111-1111-4111-8111-111111111111', cwd: '/w', title: 't', modified: 0, running: false, recent: true }];
          stream.write(info.command.startsWith('python3 -c') ? JSON.stringify(sessions) + '\n' : '');
          stream.exit(0);
          stream.end();
        });
        session.on('shell', (ok) => {
          const stream = ok();
          stream.write('welcome\n');
          stream.pipe(stream);
        });
      }));
    });
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

function openSocket(base, headers) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`, { headers });
    ws.on('open', () => resolve(ws));
    ws.on('unexpected-response', (_req, res) => { ws.terminate(); reject(new Error(String(res.statusCode))); });
    ws.on('error', reject);
  });
}

// Resolves with all output once `until` appears, or with the error text.
function shell(ws, input, until, extra = {}) {
  return new Promise((resolve) => {
    let out = '';
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw);
      if (msg.type === 'error') resolve(`error: ${msg.data}`);
      if (msg.type === 'connected') ws.send(JSON.stringify({ type: 'input', data: Buffer.from(input).toString('base64') }));
      if (msg.type === 'output') {
        out += Buffer.from(msg.data, 'base64');
        if (out.includes(until)) resolve(out);
      }
    });
    ws.send(JSON.stringify({ type: 'shell', device: 'box', ...extra }));
  });
}

test('web server end to end', { timeout: 30_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'anyd-'));
  let sshd = await startSsh(newKey());
  t.after(() => sshd.close());
  const sshPort = sshd.address().port;
  writeFileSync(join(dir, 'key'), newKey());
  writeFileSync(join(dir, 'devices.yaml'), JSON.stringify({
    devices: [{ name: 'box', host: '127.0.0.1', port: sshPort, username: 'me', privateKey: join(dir, 'key'), os: 'linux' }],
  }));

  const env = { ...process.env, PORT: '0', ANYD_TOKEN: TOKEN, ANYD_HOOK_TOKEN: HOOK_TOKEN, ANYD_UPLOADS: join(dir, 'up'), ANYD_CONFIG: join(dir, 'devices.yaml'), ANYD_KNOWN_HOSTS: join(dir, 'known.json') };
  delete env.HOST;
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/server.js', import.meta.url))], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill());
  const base = await new Promise((resolve, reject) => {
    let log = '';
    child.on('exit', () => reject(new Error('server exited')));
    child.stdout.on('data', (d) => {
      log += d;
      const m = log.match(/listening on (127\.0\.0\.1:\d+)/);   // also proves the default bind address
      if (m) resolve(`http://${m[1]}`);
    });
  });
  const login = (token, origin = base) => fetch(`${base}/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ token }),
  });

  const home = await fetch(base, { redirect: 'manual' });
  assert.equal(home.status, 302);
  assert.equal(home.headers.get('location'), '/login');
  assert.equal((await fetch(`${base}/login`)).status, 200);
  assert.equal((await fetch(`${base}/api/devices`)).status, 401);
  assert.equal((await login('wrong')).status, 401);
  assert.equal((await login(TOKEN, 'https://evil.example')).status, 403);

  const ok = await login(TOKEN);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  const Cookie = ok.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(base, { headers: { Cookie } })).status, 200);
  const devices = await (await fetch(`${base}/api/devices`, { headers: { Cookie } })).json();
  assert.ok(devices.some(d => d.name === 'box'));

  await assert.rejects(openSocket(base, { Origin: base }), /401/);
  await assert.rejects(openSocket(base, { Cookie }), /403/);
  await assert.rejects(openSocket(base, { Cookie, Origin: 'https://evil.example' }), /403/);
  await assert.rejects(openSocket(base, { Cookie, Origin: 'http://evil.example', Host: 'evil.example' }), /403/);

  const ws = await openSocket(base, { Cookie, Origin: base });
  ws.send('null');
  ws.send('{"type":"input"}');
  assert.match(await shell(ws, 'ping-123', 'ping-123'), /welcome/);
  ws.close();

  // Claude sessions: listed over SSH, reopened by typing the resume line into the shell.
  const post = (body) => fetch(`${base}/api/claude-sessions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie, Origin: base }, body: JSON.stringify(body),
  });
  const listed = await (await post({ deviceName: 'box' })).json();
  assert.equal(listed.sessions[0].id, '11111111-1111-4111-8111-111111111111');
  assert.equal(listed.sessions[0].active, true);
  assert.equal((await post({ deviceName: 'nope' })).status, 404);
  assert.equal((await fetch(`${base}/api/claude-sessions`, { method: 'POST', headers: { Origin: base } })).status, 401);

  const resumeWs = await openSocket(base, { Cookie, Origin: base });
  const id = '11111111-1111-4111-8111-111111111111';
  assert.match(await shell(resumeWs, '', `--resume ${id}`, { resume: { id, cwd: '/w' } }), /cd -- '\/w' && claude --resume 1111/);
  resumeWs.close();
  const badWs = await openSocket(base, { Cookie, Origin: base });
  assert.match(await shell(badWs, '', 'never', { resume: { id: 'x;id', cwd: '/w' } }), /^error: Invalid session id/);
  badWs.close();

  // Notifications: first contact learns the cursor, then a hook event wakes the long poll.
  const bearer = { Authorization: `Bearer ${TOKEN}` };
  assert.equal((await fetch(`${base}/api/notifications`)).status, 401);
  const first = await (await fetch(`${base}/api/notifications`, { headers: bearer })).json();
  assert.deepEqual(first.events, []);
  const waiting = fetch(`${base}/api/notifications?after=${first.last}&wait=10`, { headers: bearer }).then(r => r.json());
  const hook = (headers, body) => fetch(`${base}/api/hook?entry=claude-desktop`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const stop = { hook_event_name: 'Stop', session_id: id, cwd: '/w', last_assistant_message: 'All tests pass.' };
  assert.equal((await hook({ Authorization: `Bearer ${TOKEN}` }, stop)).status, 403);          // web token is not the hook token
  assert.equal((await hook({ Authorization: `Bearer ${HOOK_TOKEN}`, 'X-Forwarded-For': '1.2.3.4' }, stop)).status, 403);
  assert.deepEqual(await (await hook({ Authorization: `Bearer ${HOOK_TOKEN}` }, stop)).json(), { ok: true, sent: true });
  const got = await waiting;
  assert.equal(got.events.length, 1);
  assert.equal(got.events[0].kind, 'done');
  assert.equal(got.events[0].source, 'desktop');
  assert.equal(got.events[0].text, 'All tests pass.');

  // Uploads: chunks in order, a retried chunk is not added twice.
  const started = await (await fetch(`${base}/api/uploads`, {
    method: 'POST', headers: { ...bearer, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '../a b.png', size: 6 }),
  })).json();
  const put = (offset, data) => fetch(`${base}/api/uploads/${started.id}?offset=${offset}`, {
    method: 'PUT', headers: { ...bearer, 'Content-Type': 'application/octet-stream' }, body: data,
  });
  assert.equal((await (await put(0, 'abc')).json()).received, 3);
  assert.equal((await (await put(0, 'abc')).json()).received, 3);   // retried
  assert.equal((await put(5, 'x')).status, 400);
  assert.equal((await (await put(3, 'def')).json()).received, 6);
  assert.equal((await fetch(`${base}/api/uploads`, {
    method: 'POST', headers: { ...bearer, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'big', size: 26 * 1024 * 1024 }),
  })).status, 400);
  assert.equal((await fetch(`${base}/api/attachment?device=box&path=/etc/passwd`, { headers: bearer })).status, 400);

  // Same address, different host key: must be refused.
  sshd.close();
  sshd = await startSsh(newKey(), sshPort);
  const again = await openSocket(base, { Cookie, Origin: base });
  assert.match(await shell(again, 'x', 'x'), /^error: HOST KEY CHANGED/);
  again.close();
});
