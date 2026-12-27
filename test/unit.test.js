import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, existsSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clientIp, createAuth, loadToken } from '../src/auth.js';
import { checkHostKey } from '../src/hostkeys.js';
import { listDirsCommand } from '../src/ssh.js';
import { listSessionsCommand, resumeCommand } from '../src/claude-sessions.js';

const TOKEN = 'a'.repeat(32);
const tmp = () => mkdtempSync(join(tmpdir(), 'anyd-'));
const req = (headers = {}, remoteAddress = '127.0.0.1') => ({ headers, socket: { remoteAddress } });

test('token is random, private and reused', { skip: process.platform === 'win32' }, () => {
  const path = join(tmp(), 'token');
  const token = loadToken(path, '');
  assert.equal(token.length, 64);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(loadToken(path, ''), token);
  assert.throws(() => loadToken(path, 'short'));
});

test('X-Forwarded-For is trusted only from a local proxy, last entry only', () => {
  assert.equal(clientIp(req({ 'x-forwarded-for': '100.1.1.1, 100.2.2.2' })), '100.2.2.2');
  assert.equal(clientIp(req({ 'x-forwarded-for': '100.1.1.1' }, '::ffff:192.168.1.5')), '192.168.1.5');
  assert.equal(clientIp(req()), null);
  assert.equal(clientIp(req({ 'x-forwarded-for': '--help' })), null);
});

test('only the token or a listed Tailscale user is let in', async () => {
  const whois = async (ip) => ({ '100.1.1.1': 'Me@example.com', '100.2.2.2': 'other@example.com' })[ip] || null;
  const auth = createAuth({ token: TOKEN, allowedUsers: ['me@example.com'], whois });
  const from = (ip) => auth.isAuthorized(req({ 'x-forwarded-for': ip }));
  assert.equal(await from('100.1.1.1'), true);
  assert.equal(await from('100.2.2.2'), false);
  assert.equal(await from('8.8.8.8'), false);
  assert.equal(await auth.isAuthorized(req()), false);
  assert.equal(await auth.isAuthorized(req({ cookie: `x=1; anyd_token=${TOKEN}` })), true);
  assert.equal(await auth.isAuthorized(req({ cookie: 'anyd_token=wrong' })), false);
  const noUsers = createAuth({ token: TOKEN, whois });
  assert.equal(await noUsers.isAuthorized(req({ 'x-forwarded-for': '100.1.1.1' })), false);
});

test('origin and host checks', () => {
  const auth = createAuth({ token: TOKEN, allowedOrigins: ['https://term.example.com'] });
  const origin = (o, host = 'localhost:8895') => auth.originAllowed(req({ origin: o, host }));
  assert.equal(origin('http://localhost:8895'), true);
  assert.equal(origin('https://term.example.com'), true);
  assert.equal(origin('http://localhost:3000'), false);
  assert.equal(origin('https://evil.example'), false);
  assert.equal(origin('null'), false);
  assert.equal(origin(undefined), false);
  for (const h of ['localhost:8895', '127.0.0.1', '[::1]:8895', 'pc.tail1.ts.net:8893', 'term.example.com']) {
    assert.equal(auth.hostAllowed(req({ host: h })), true, h);
  }
  for (const h of ['evil.example:8895', 'ts.net.evil.example', undefined]) {
    assert.equal(auth.hostAllowed(req({ host: h })), false, String(h));
  }
});

test('host keys: remembered first, refused when changed or unreadable', () => {
  const path = join(tmp(), 'known.json');
  assert.equal(checkHostKey('h', 22, Buffer.from('one'), path), null);
  assert.equal(checkHostKey('h', 22, Buffer.from('one'), path), null);
  assert.match(checkHostKey('h', 22, Buffer.from('two'), path), /HOST KEY CHANGED/);
  assert.equal(checkHostKey('h', 2222, Buffer.from('two'), path), null);
  assert.equal(Object.keys(JSON.parse(readFileSync(path, 'utf8'))).length, 2);
  writeFileSync(path, 'broken');
  assert.match(checkHostKey('h', 22, Buffer.from('one'), path), /Cannot read/);
});

test('directory listing never runs the path as code', { skip: process.platform === 'win32' }, () => {
  const dir = tmp();
  mkdirSync(join(dir, "it's here", 'child'), { recursive: true });
  const run = (p) => execFileSync('sh', ['-c', listDirsCommand(p, 'linux')], { cwd: dir, env: { ...process.env, HOME: dir }, encoding: 'utf8' }).trim();
  assert.equal(run(join(dir, "it's here")), join(dir, "it's here", 'child') + '/');
  assert.equal(run('~'), join(dir, "it's here") + '/');
  for (const evil of ['$(touch pwned)', '`touch pwned`', '; touch pwned;', "'; touch pwned; '", 'x\ntouch pwned\n']) run(evil);
  assert.equal(existsSync(join(dir, 'pwned')), false);
  assert.throws(() => listDirsCommand({ a: 1 }, 'linux'));
});

test('Windows listing passes the path only as encoded data', () => {
  const cmd = listDirsCommand(`C:/x'; Remove-Item y; "`, 'windows');
  assert.match(cmd, /^powershell -NoProfile -EncodedCommand [A-Za-z0-9+/=]+$/);
  assert.doesNotMatch(Buffer.from(cmd.split(' ').pop(), 'base64').toString('utf16le'), /Remove-Item/);
});

test('Claude sessions are listed newest first, with titles, skipping headless runs', { skip: process.platform === 'win32' }, () => {
  const home = tmp();
  const proj = join(home, '.claude', 'projects', '-work-app');
  mkdirSync(proj, { recursive: true });
  const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333'];
  const rec = (o) => JSON.stringify(o) + '\n';
  writeFileSync(join(proj, `${ids[0]}.jsonl`),
    rec({ type: 'user', cwd: "/work/it's app", entrypoint: 'claude-desktop', message: { role: 'user', content: 'fix\nthe build' } }) +
    'not json\n' + rec({ type: 'custom-title', customTitle: 'Build fix' }) + rec({ type: 'last-prompt', lastPrompt: 'and the tests' }));
  writeFileSync(join(proj, `${ids[1]}.jsonl`),
    rec({ type: 'user', cwd: '/work/app', entrypoint: 'cli', message: { role: 'user', content: [{ type: 'text', text: 'hello there' }] } }));
  writeFileSync(join(proj, `${ids[2]}.jsonl`),
    rec({ type: 'user', cwd: '/work/app', entrypoint: 'sdk-cli', message: { role: 'user', content: 'headless' } }));
  writeFileSync(join(proj, 'not-a-session.jsonl'), rec({ cwd: '/x' }));
  const old = Date.now() / 1000 - 3600;
  utimesSync(join(proj, `${ids[1]}.jsonl`), old, old);
  const run = (...a) => JSON.parse(execFileSync('sh', ['-c', listSessionsCommand(...a)], { env: { ...process.env, HOME: home, CLAUDE_CONFIG_DIR: '' }, encoding: 'utf8' }));

  const list = run(10, false);
  assert.deepEqual(list.map(s => s.id), [ids[0], ids[1]]);
  assert.equal(list[0].title, 'Build fix');
  assert.equal(list[0].lastPrompt, 'and the tests');
  assert.equal(list[0].cwd, "/work/it's app");
  assert.equal(list[0].recent, true);
  assert.equal(list[1].title, 'hello there');
  assert.equal(list[1].recent, false);
  assert.equal(run(10, true).length, 3);
  assert.equal(run(1, true).length, 1);
  const kept = run(10, false, [ids[2], 'not-a-uuid; rm -rf ~']);     // chats started from the app stay listed
  assert.deepEqual(kept.map(s => s.id).sort(), [...ids].sort());
  assert.ok(kept.every(s => !s.running), 'its own command line must not make a session look open');
  assert.match(listSessionsCommand('1; rm -rf /'), / 1 0$/);
});

test('resume command quotes the folder and accepts only a session UUID', { skip: process.platform === 'win32' }, () => {
  const id = '11111111-1111-4111-8111-111111111111';
  assert.equal(resumeCommand({ id, cwd: '/home/me/work' }), `cd -- '/home/me/work' && claude --resume ${id}`);
  assert.match(resumeCommand({ id, cwd: '/w', fork: true }), /--fork-session$/);
  for (const bad of ['x; rm -rf ~', `${id}; touch pwned`, '', null, 42]) assert.throws(() => resumeCommand({ id: bad, cwd: '/w' }));
  for (const bad of ['relative', '/a\nb', null]) assert.throws(() => resumeCommand({ id, cwd: bad }));

  const dir = tmp();
  for (const evil of ["$(touch pwned)", "'; touch pwned; '", '`touch pwned`']) {
    const cwd = join(dir, evil);
    mkdirSync(cwd);
    const cmd = resumeCommand({ id, cwd }).replace(/ && claude .*/, ' && pwd');
    assert.equal(execFileSync('sh', ['-c', cmd], { cwd: dir, encoding: 'utf8' }).trim(), cwd);
  }
  assert.equal(existsSync(join(dir, 'pwned')), false);
});
