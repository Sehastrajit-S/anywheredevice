// Phone notifications: "Claude is done" and "Claude needs you". A short in-memory list of events that the
// Android app long-polls (GET /api/notifications?after=<id>&wait=50), so nothing goes through Google or any
// other service: it all stays on the tailnet. Ids are millisecond timestamps, so they keep growing across
// server restarts and the app's cursor stays valid.
import { closeSync, openSync, readSync, fstatSync, realpathSync } from 'fs';
import { homedir } from 'os';
import { join, sep } from 'path';

const KEEP = 200;
const MAX_TEXT = 400;
const events = [];
const waiters = new Set();
let lastId = Date.now();

function clip(s, n = MAX_TEXT) {
  const t = typeof s === 'string' ? s.trim() : '';
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

// A reply that ends with a question is waiting for an answer, not finished.
export function asksQuestion(text) {
  const lines = String(text || '').trim().split('\n').map(l => l.trim()).filter(Boolean);
  const last = (lines.pop() || '').replace(/[*_`)\s]+$/, '');
  return last.endsWith('?');
}

/** ev: { kind: 'done'|'input'|'error', source: 'app'|'desktop'|'cli', device, sessionId, cwd, title, text } */
export function publish(ev) {
  lastId = Math.max(Date.now(), lastId + 1);
  const e = {
    id: lastId,
    time: Date.now(),
    kind: ['done', 'input', 'error'].includes(ev.kind) ? ev.kind : 'done',
    source: ev.source || 'app',
    device: ev.device || null,
    sessionId: ev.sessionId || null,
    cwd: ev.cwd || null,
    title: clip(ev.title, 120) || 'Claude',
    text: clip(ev.text),
  };
  events.push(e);
  if (events.length > KEEP) events.shift();
  for (const wake of [...waiters]) wake();
  return e;
}

export function latestId() { return lastId; }

// Events after `after`, waiting up to `waitMs` for one to arrive. Without `after` (first contact) nothing is
// replayed: the app only learns where to start.
export function poll(after, waitMs, signal) {
  const pick = () => ({ last: lastId, events: events.filter(e => e.id > after) });
  if (!Number.isFinite(after) || after < 0) return Promise.resolve({ last: lastId, events: [] });
  const now = pick();
  if (now.events.length || waitMs <= 0) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); waiters.delete(done); signal?.removeEventListener?.('abort', done); resolve(pick()); };
    const timer = setTimeout(done, waitMs);
    waiters.add(done);
    signal?.addEventListener?.('abort', done);
  });
}

// ---- Claude Code hooks (sessions started in the desktop app or a terminal) ----

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The conversation's title, read from the end of its transcript (custom title > AI title > summary).
export function transcriptTitle(path, { home = homedir() } = {}) {
  let fd;
  try {
    const projects = realpathSync(join(process.env.CLAUDE_CONFIG_DIR || join(home, '.claude'), 'projects'));
    const real = realpathSync(path);
    if (!real.startsWith(projects + sep) || !real.endsWith('.jsonl')) return null;
    fd = openSync(real, 'r');
    const size = fstatSync(fd).size;
    const len = Math.min(size, 512 * 1024);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    let custom = null, ai = null, summary = null;
    for (const line of buf.toString('utf8').split('\n')) {
      if (!line.includes('itle') && !line.includes('"summary"')) continue;
      try {
        const o = JSON.parse(line);
        if (o.type === 'custom-title' && o.customTitle) custom = o.customTitle;
        else if (o.type === 'ai-title' && o.aiTitle) ai = o.aiTitle;
        else if (o.type === 'summary' && o.summary) summary = o.summary;
      } catch { /* a line cut in half at the start of the window */ }
    }
    return custom || ai || summary;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// A Claude Code hook payload (Stop or Notification) -> an event to publish, or null to ignore it.
// entry: the session's CLAUDE_CODE_ENTRYPOINT (the hook script passes it along).
export function hookToEvent(body, entry, opts = {}) {
  if (!body || typeof body !== 'object') return null;
  const sessionId = UUID.test(body.session_id || '') ? body.session_id : null;
  if (!sessionId) return null;
  // Headless runs (`claude -p`): the app's own chats are announced by the server itself, scripts never.
  if (/^sdk/.test(entry || '')) return null;
  const source = entry === 'claude-desktop' ? 'desktop' : 'cli';
  const folder = typeof body.cwd === 'string' ? body.cwd.replace(/\/+$/, '').split('/').pop() : '';
  const title = (body.transcript_path && transcriptTitle(body.transcript_path, opts)) || folder || null;
  const base = { source, sessionId, cwd: typeof body.cwd === 'string' ? body.cwd : null, title, device: opts.device };
  if (body.hook_event_name === 'Stop') {
    if (body.stop_hook_active) return null;          // a Stop hook made Claude carry on: not finished yet
    const text = typeof body.last_assistant_message === 'string' ? body.last_assistant_message : '';
    return { ...base, kind: asksQuestion(text) ? 'input' : 'done', text: text || 'Finished.' };
  }
  if (body.hook_event_name === 'Notification') {
    // "Waiting for your input" comes a minute after every reply, which the Stop event already announced.
    if (body.notification_type === 'idle_prompt') return null;
    return { ...base, kind: 'input', text: body.message || 'Claude needs your input.' };
  }
  return null;
}
