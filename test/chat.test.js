import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chatCommand, streamEvents, toMessages, toolSummary } from '../src/chat.js';
import { asksQuestion, hookToEvent, poll, publish } from '../src/notify.js';
import { isUploadPath, splitAttachments, storeCommand, safeName, withAttachments, startUpload, writeChunk, takeUploads } from '../src/uploads.js';
import { createAuth } from '../src/auth.js';

const ID = '11111111-1111-4111-8111-111111111111';

test('transcript records become chat messages with tool results attached', () => {
  const msgs = toMessages([
    { role: 'user', content: 'fix the build' },
    { role: 'user', content: '<command-name>/clear</command-name>' },
    { role: 'user', content: 'reminder', meta: true },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'x' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'Looking.' }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test', x: { deep: 1 } } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: 'ok' }], is_error: true }] },
    { role: 'assistant', content: [{ type: 'text', text: 'Fixed.' }] },
    { role: 'user', content: [{ type: 'text', text: 'thanks' }] },
  ]);
  assert.deepEqual(msgs.map(m => m.role), ['user', 'assistant', 'user']);
  assert.equal(msgs[0].text, 'fix the build');
  assert.deepEqual(msgs[1].blocks.map(b => b.type), ['text', 'tool', 'text']);
  assert.deepEqual(msgs[1].blocks[1], { type: 'tool', id: 't1', name: 'Bash', summary: 'npm test', input: { command: 'npm test' }, result: 'ok', isError: true });
  assert.equal(msgs[2].text, 'thanks');
});

test('tool summaries', () => {
  assert.equal(toolSummary('Bash', { command: 'ls', description: 'List files' }), 'List files');
  assert.equal(toolSummary('Edit', { file_path: '/a/b.js' }), '/a/b.js');
  assert.equal(toolSummary('mcp__x__y', {}), 'mcp__x__y');
});

test('stream-json lines become app events', () => {
  const ev = (o) => streamEvents(JSON.stringify(o));
  assert.deepEqual(ev({ type: 'system', subtype: 'init', session_id: ID, cwd: '/w' }), [{ type: 'session', id: ID, cwd: '/w' }]);
  assert.deepEqual(ev({ type: 'system', subtype: 'status' }), []);
  assert.deepEqual(ev({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } } }), [{ type: 'delta', text: 'Hi' }]);
  assert.equal(ev({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hi' }] } })[0].blocks[0].text, 'Hi');
  assert.deepEqual(ev({ type: 'assistant', parent_tool_use_id: 't', message: { content: [{ type: 'text', text: 'sub' }] } }), []);
  assert.deepEqual(ev({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'out' }] } }),
    [{ type: 'tool_result', toolId: 't1', text: 'out', isError: false }]);
  assert.deepEqual(ev({ type: 'result', is_error: false, result: 'done', session_id: ID }), [{ type: 'result', isError: false, text: 'done', sessionId: ID }]);
  assert.deepEqual(streamEvents('not json'), []);
});

test('chat command: id must be a UUID, folder quoted, prompt never on the command line', { skip: process.platform === 'win32' }, () => {
  assert.match(chatCommand({ id: ID, cwd: '/w', fork: true }), /--permission-mode auto --resume 1111.* --fork-session$/);
  assert.match(chatCommand({ cwd: '/w' }), /&& echo "PID:\$\$" && /);
  assert.doesNotMatch(chatCommand({ cwd: '/w' }), /--resume/);
  assert.throws(() => chatCommand({ id: 'x; rm -rf ~', cwd: '/w' }));
  assert.throws(() => chatCommand({ cwd: 'relative' }));
  const dir = mkdtempSync(join(tmpdir(), 'anyd-'));
  for (const evil of ["$(touch pwned)", "'; touch pwned; '"]) {
    const cwd = join(dir, evil);
    mkdirSync(cwd);
    const cmd = chatCommand({ cwd }).replace(/ && echo .*/, ' && pwd');
    assert.equal(execFileSync('sh', ['-c', cmd], { cwd: dir, encoding: 'utf8' }).trim(), cwd);
  }
  assert.equal(existsSync(join(dir, 'pwned')), false);
});

test('bearer token: accepted for the app, and only without a browser Origin', async () => {
  const token = 'b'.repeat(32);
  const auth = createAuth({ token });
  const req = (headers) => ({ headers: { host: 'localhost', ...headers }, socket: { remoteAddress: '127.0.0.1' } });
  assert.equal(await auth.isAuthorized(req({ authorization: `Bearer ${token}` })), true);
  assert.equal(await auth.isAuthorized(req({ authorization: 'Bearer wrong' })), false);
  assert.equal(auth.originAllowed(req({ authorization: `Bearer ${token}` })), true);
  assert.equal(auth.originAllowed(req({ authorization: 'Bearer wrong' })), false);
  assert.equal(auth.originAllowed(req({})), false);
  assert.equal(auth.originAllowed(req({ authorization: `Bearer ${token}`, origin: 'https://evil.example' })), false);
});

test('attachments: names, chunks, prompt lines and back', () => {
  assert.equal(safeName('../../etc/pass wd'), 'pass wd');
  assert.equal(safeName("a'$(x)`.png"), 'a__(x)_.png');
  assert.equal(safeName('...'), 'file');
  assert.equal(safeName('x'.repeat(300) + '.jpeg').length, 100);
  const a = '/home/u/.cache/anywhere/uploads/' + ID + '/a.png';
  const p = withAttachments('what is this?', [a, '/home/u/b.pdf']);
  assert.equal(p, `what is this?\n\n[Attached file: ${a}]\n[Attached file: /home/u/b.pdf]`);
  assert.deepEqual(splitAttachments(p), { text: 'what is this?', attachments: [{ name: 'a.png', path: a }, { name: 'b.pdf', path: '/home/u/b.pdf' }] });
  assert.deepEqual(splitAttachments('plain'), { text: 'plain', attachments: [] });
  assert.equal(withAttachments('', ['/a']), 'Have a look at the attached file.\n\n[Attached file: /a]');
  assert.equal(toMessages([{ role: 'user', content: p }])[0].attachments.length, 2);
  assert.equal(toMessages([{ role: 'user', content: 'hi' }])[0].attachments, undefined);
  assert.match(storeCommand(ID, "x'y.png"), /cat > "\$HOME\/\.cache\/anywhere\/uploads\/1111[^ ]*\/"'x_y\.png'/);
  assert.throws(() => storeCommand('nope', 'a'), /Invalid upload id/);
  assert.ok(isUploadPath(`/home/u/.cache/anywhere/uploads/${ID}/a b.png`));
  assert.ok(!isUploadPath(`/home/u/.cache/anywhere/uploads/${ID}/../../.ssh/id_ed25519`));
  assert.ok(!isUploadPath('/etc/passwd'));
  assert.match(chatCommand({ cwd: '/w', withFiles: true }), /--add-dir "\$HOME\/\.cache\/anywhere\/uploads"/);
  assert.doesNotMatch(chatCommand({ cwd: '/w' }), /--add-dir/);

  const up = startUpload({ name: 'n.txt', size: 6 });
  assert.equal(writeChunk(up.id, 0, Buffer.from('abc')).received, 3);
  assert.equal(writeChunk(up.id, 0, Buffer.from('abc')).received, 3);       // a retried chunk
  assert.throws(() => writeChunk(up.id, 5, Buffer.from('x')), /out of order/);
  assert.throws(() => takeUploads([up.id]), /didn't finish/);
  assert.equal(writeChunk(up.id, 3, Buffer.from('def')).complete, true);
  assert.equal(takeUploads([up.id])[0].name, 'n.txt');
  assert.throws(() => takeUploads(['x']), /missing/);
  assert.throws(() => startUpload({ name: 'big', size: 26 * 1024 * 1024 }), /25 MB/);
});

test('notifications: questions, hooks and the long poll', async () => {
  assert.ok(asksQuestion('Done.\n\nShall I push it?'));
  assert.ok(asksQuestion('Which one do you want? **'));
  assert.ok(!asksQuestion('Pushed. Is it ok? Yes, it is.'));
  const stop = { hook_event_name: 'Stop', session_id: ID, cwd: '/w', last_assistant_message: 'Want me to deploy?' };
  assert.equal(hookToEvent(stop, 'claude-desktop').kind, 'input');
  assert.equal(hookToEvent(stop, 'cli').source, 'cli');
  assert.equal(hookToEvent(stop, 'sdk-cli'), null);
  assert.equal(hookToEvent({ ...stop, stop_hook_active: true }, 'cli'), null);
  assert.equal(hookToEvent({ ...stop, session_id: 'x' }, 'cli'), null);
  const perm = { hook_event_name: 'Notification', session_id: ID, message: 'Claude needs your permission to use Bash', notification_type: 'permission_prompt' };
  assert.deepEqual([hookToEvent(perm, 'cli').kind, hookToEvent(perm, 'cli').text], ['input', 'Claude needs your permission to use Bash']);
  assert.equal(hookToEvent({ ...perm, notification_type: 'idle_prompt' }, 'cli'), null);

  assert.deepEqual((await poll(-1, 0)).events, []);
  const { last } = await poll(-1, 0);
  const later = poll(last, 5000);
  const e = publish({ kind: 'done', title: 't', text: 'x'.repeat(1000) });
  const got = await later;
  assert.deepEqual(got.events.map(x => x.id), [e.id]);
  assert.ok(e.text.length <= 400);
  const t0 = Date.now();
  assert.deepEqual((await poll(e.id, 200)).events, []);
  assert.ok(Date.now() - t0 >= 150);
});
