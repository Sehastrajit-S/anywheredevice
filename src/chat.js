// Chat with Claude Code sessions for the Android app: read a conversation as messages, and run one turn of it
// headless (`claude -p --resume <id>`) with the reply streamed back as simple events.
import { execCommand } from './ssh.js';
import { DEVICE_DIR, splitAttachments } from './uploads.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sh = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const MAX_RESULT = 4000;     // characters of a tool result sent to the phone
const MAX_INPUT = 800;       // characters of each tool input field

function checkId(id) {
  if (typeof id !== 'string' || !UUID.test(id)) throw new Error('Invalid session id');
  return id;
}
function checkDir(cwd) {
  if (typeof cwd !== 'string' || !cwd.startsWith('/') || /[\0\r\n]/.test(cwd)) throw new Error('Invalid folder');
  return cwd;
}

// Runs on the device: prints the conversation as JSON records (only user and assistant messages of the main
// thread). Argument 1: session id; argument 2: how many records at most (the newest are kept).
export const TRANSCRIPT_SCRIPT = String.raw`
import glob, json, os, sys
sid, limit = sys.argv[1], int(sys.argv[2])
base = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~/.claude")
paths = glob.glob(os.path.join(base, "projects", "*", sid + ".jsonl"))
if not paths:
    print(json.dumps({"error": "Session not found"})); sys.exit(0)
out = []
cwd = None
with open(paths[0], "rb") as f:
    for raw in f:
        try:
            o = json.loads(raw)
        except ValueError:
            continue
        if not isinstance(o, dict) or o.get("type") not in ("user", "assistant") or o.get("isSidechain"):
            continue
        cwd = o.get("cwd") or cwd
        msg = o.get("message") or {}
        out.append({"role": msg.get("role") or o["type"], "content": msg.get("content"), "meta": bool(o.get("isMeta")),
                    "time": o.get("timestamp")})
print(json.dumps({"cwd": cwd, "records": out[-limit:]}))
`;

function trimInput(input) {
  if (!input || typeof input !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    if (typeof v === 'string') out[k] = v.length > MAX_INPUT ? v.slice(0, MAX_INPUT) + '…' : v;
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
  }
  return out;
}

// One line saying what a tool call does, for the collapsed tool row in the app.
export function toolSummary(name, input = {}) {
  const pick = (...keys) => keys.map(k => input[k]).find(v => typeof v === 'string' && v);
  const first = pick('description', 'command', 'file_path', 'path', 'pattern', 'url', 'query', 'prompt', 'skill');
  switch (name) {
    case 'Bash': return pick('description', 'command') || 'Run a command';
    case 'Read': case 'Write': case 'Edit': case 'NotebookEdit': return pick('file_path', 'notebook_path') || name;
    case 'Grep': case 'Glob': return pick('pattern') || name;
    case 'WebFetch': return pick('url') || name;
    case 'WebSearch': return pick('query') || name;
    default: return first || name;
  }
}

function resultText(content) {
  let text = '';
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) {
    text = content.map(p => (p && p.type === 'text' ? p.text : p && p.type === 'image' ? '[image]' : '')).join('\n');
  }
  return text.length > MAX_RESULT ? text.slice(0, MAX_RESULT) + '\n…' : text;
}

// Text the person typed, or null for records Claude Code adds itself (command output, reminders, caveats).
function promptText(content) {
  let text = content;
  if (Array.isArray(content)) {
    if (content.some(p => p && p.type === 'tool_result')) return null;
    text = content.filter(p => p && p.type === 'text').map(p => p.text).join('\n');
  }
  if (typeof text !== 'string') return null;
  text = text.trim();
  if (!text || text.startsWith('<') || text.startsWith('Caveat:') || text.startsWith('[Request interrupted')) return null;
  return text;
}

function assistantBlocks(content) {
  if (!Array.isArray(content)) return typeof content === 'string' && content ? [{ type: 'text', text: content }] : [];
  const blocks = [];
  for (const p of content) {
    if (!p) continue;
    if (p.type === 'text' && p.text?.trim()) blocks.push({ type: 'text', text: p.text });
    else if (p.type === 'tool_use') {
      const input = trimInput(p.input);
      blocks.push({ type: 'tool', id: p.id, name: p.name, summary: toolSummary(p.name, input), input });
    }
  }
  return blocks;
}

function toolResults(content) {
  if (!Array.isArray(content)) return [];
  return content.filter(p => p && p.type === 'tool_result')
    .map(p => ({ toolId: p.tool_use_id, text: resultText(p.content), isError: Boolean(p.is_error) }));
}

// Raw transcript records -> chat messages. Consecutive assistant records become one message, and tool results
// are attached to the tool block that asked for them.
export function toMessages(records) {
  const messages = [];
  const tools = new Map();
  for (const r of records) {
    if (r.role === 'user') {
      for (const res of toolResults(r.content)) {
        const tool = tools.get(res.toolId);
        if (tool) Object.assign(tool, { result: res.text, isError: res.isError });
      }
      const text = r.meta ? null : promptText(r.content);
      if (text) {
        const { text: shown, attachments } = splitAttachments(text);
        messages.push(attachments.length ? { role: 'user', text: shown, attachments, time: r.time } : { role: 'user', text, time: r.time });
      }
    } else if (r.role === 'assistant') {
      const blocks = assistantBlocks(r.content);
      if (!blocks.length) continue;
      let last = messages[messages.length - 1];
      if (!last || last.role !== 'assistant') {
        last = { role: 'assistant', blocks: [], time: r.time };
        messages.push(last);
      }
      for (const b of blocks) {
        if (b.type === 'tool') tools.set(b.id, b);
        last.blocks.push(b);
      }
    }
  }
  return messages;
}

export async function readTranscript(conn, id, limit = 400) {
  const n = Math.max(1, Math.min(2000, Number.parseInt(limit, 10) || 400));
  const { stdout, stderr } = await execCommand(conn, `python3 -c ${sh(TRANSCRIPT_SCRIPT)} ${checkId(id)} ${n}`);
  if (!stdout) throw new Error(stderr.split('\n').pop() || 'No answer from the device');
  const data = JSON.parse(stdout.split('\n').pop());
  if (data.error) throw new Error(data.error);
  return { cwd: data.cwd, messages: toMessages(data.records) };
}

// The command that runs one turn. The prompt goes in on stdin, so it is never part of the command line.
// Auto mode: Claude decides which actions are safe, as in the desktop app.
// withFiles: the message has attachments, so Claude may read the uploads folder without asking.
export function chatCommand({ id, cwd, fork = false, withFiles = false } = {}) {
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', 'auto'];
  if (withFiles) args.push('--add-dir', `"${DEVICE_DIR}"`);
  if (id) args.push('--resume', checkId(id));
  if (id && fork) args.push('--fork-session');
  // The first line is the process id (the shell execs claude, so it keeps it), so Stop can kill exactly that.
  return `cd -- ${sh(checkDir(cwd))} && echo "PID:$$" && PATH="$HOME/.local/bin:$PATH" exec claude ${args.join(' ')}`;
}

// One line of Claude's stream-json output -> the events the app understands (zero or more).
export function streamEvents(line) {
  let o;
  try { o = JSON.parse(line); } catch { return []; }
  if (!o || typeof o !== 'object') return [];
  switch (o.type) {
    case 'system':
      return o.subtype === 'init' && o.session_id ? [{ type: 'session', id: o.session_id, cwd: o.cwd }] : [];
    case 'stream_event': {
      const e = o.event || {};
      if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') return [{ type: 'delta', text: e.delta.text }];
      return [];
    }
    case 'assistant': {
      if (o.parent_tool_use_id) return [];          // a subagent's own steps
      const blocks = assistantBlocks(o.message?.content);
      return blocks.length ? [{ type: 'assistant', blocks }] : [];
    }
    case 'user':
      if (o.parent_tool_use_id) return [];
      return toolResults(o.message?.content).map(r => ({ type: 'tool_result', ...r }));
    case 'result':
      return [{ type: 'result', isError: Boolean(o.is_error), text: typeof o.result === 'string' ? o.result : '', sessionId: o.session_id }];
    default:
      return [];
  }
}

// Runs one turn on an open SSH connection. onEvent gets each event; resolves when Claude exits.
// Returns { stop } synchronously through the onStart callback so the caller can cancel.
export function runTurn(conn, { id, cwd, fork, text, withFiles }, onEvent, onStart) {
  if (typeof text !== 'string' || !text.trim() || text.length > 100_000) throw new Error('Empty or too long message');
  const command = chatCommand({ id, cwd, fork, withFiles });
  return new Promise((resolve, reject) => {
    conn.exec(command, (err, stream) => {
      if (err) return reject(err);
      let buf = '';
      let stderr = '';
      let sawResult = false;
      // Stop: SSH servers mostly ignore signal requests, so kill the process by the id it printed first.
      let pid = null;
      let stopped = false;
      const kill = () => {
        if (!pid) return;
        conn.exec(`kill -TERM ${pid} 2>/dev/null`, (e, s) => { if (!e) s.resume(); });
      };
      onStart?.({ stop: () => { stopped = true; kill(); } });
      stream.on('data', (d) => {
        buf += d.toString();
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          const m = pid === null && /^PID:(\d+)$/.exec(line.trim());
          if (m) { pid = Number(m[1]); if (stopped) kill(); continue; }
          for (const ev of streamEvents(line)) {
            if (ev.type === 'result') sawResult = true;
            onEvent(ev);
          }
        }
      });
      stream.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-2000); });
      stream.on('close', (code) => {
        if (!sawResult) {
          const why = stopped ? 'Stopped.' : stderr.trim().split('\n').pop() || `Claude stopped (exit ${code ?? '?'})`;
          onEvent({ type: 'result', isError: !stopped, stopped, text: why });
        }
        resolve();
      });
      stream.end(text);
    });
  });
}
