// Lists the Claude Code conversations saved on a device and builds the command that reopens one.
// Claude Code keeps every conversation as ~/.claude/projects/<folder>/<session-id>.jsonl on the machine where
// it ran. Sessions the Claude desktop app runs over SSH live there too, so any terminal on that machine can
// pick them up again with `claude --resume <id>`.
import { execCommand } from './ssh.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Runs on the device (Python 3, standard library only). Reads only the start and end of each file, so it stays
// fast on long transcripts. Argument 1: how many sessions; argument 2: "1" to include headless `claude -p` runs.
export const LIST_SCRIPT = String.raw`
import glob, json, os, re, sys, time
limit = int(sys.argv[1]); include_all = sys.argv[2] == "1"
keep = set(sys.argv[3].split(",")) if len(sys.argv) > 3 else set()   # always listed (chats started from the app)
base = os.environ.get("CLAUDE_CONFIG_DIR") or os.path.expanduser("~/.claude")
uuid = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$")
files = []
for path in glob.glob(os.path.join(base, "projects", "*", "*.jsonl")):
    if uuid.match(os.path.basename(path)):
        try:
            st = os.stat(path)
            files.append((st.st_mtime, st.st_size, path))
        except OSError:
            pass
files.sort(reverse=True)

running = ""
try:
    me = {str(os.getpid()), str(os.getppid())}   # our own command line carries the kept ids
    for pid in os.listdir("/proc"):
        if pid.isdigit() and pid not in me:
            try:
                with open("/proc/%s/cmdline" % pid, "rb") as f:
                    running += f.read().replace(b"\0", b" ").decode("utf-8", "replace") + "\n"
            except OSError:
                pass
except OSError:
    pass

def records(chunk):
    for line in chunk.splitlines():
        try:
            o = json.loads(line)
        except ValueError:
            continue
        if isinstance(o, dict):
            yield o

def prompt_text(o):
    msg = o.get("message") or {}
    c = msg.get("content")
    if isinstance(c, list):
        c = " ".join(p.get("text", "") for p in c if isinstance(p, dict) and p.get("type") == "text")
    if not isinstance(c, str):
        return None
    c = re.sub(r"\[Attached file: /[^\]\n]*\]", "", c)   # files sent from the app: not part of the title
    c = " ".join(c.split())
    if not c or c.startswith("<") or c.startswith("Caveat:"):
        return None
    return c

out = []
now = time.time()
for mtime, size, path in files:
    if len(out) >= limit:
        break
    sid = os.path.basename(path)[:-6]
    try:
        with open(path, "rb") as f:
            head = f.read(262144).decode("utf-8", "replace")
            tail = head
            if size > 262144:
                f.seek(max(262144, size - 524288))
                tail = f.read().decode("utf-8", "replace")
    except OSError:
        continue
    cwd = entry = first = None
    for o in records(head):
        cwd = cwd or o.get("cwd")
        entry = entry or o.get("entrypoint")
        if first is None and o.get("type") == "user" and not o.get("isSidechain") and not o.get("isMeta"):
            first = prompt_text(o)
    if not cwd:
        continue
    if entry == "sdk-cli" and not include_all and sid not in keep:
        continue
    title = ai_title = summary = last = None
    for o in records(tail):
        t = o.get("type")
        if t == "custom-title" and o.get("customTitle"): title = o["customTitle"]
        elif t == "ai-title" and o.get("aiTitle"): ai_title = o["aiTitle"]
        elif t == "summary" and o.get("summary"): summary = o["summary"]
        elif t == "last-prompt" and o.get("lastPrompt"): last = o["lastPrompt"]
    out.append({
        "id": sid,
        "cwd": cwd,
        "title": (title or ai_title or summary or first or last or "(untitled)")[:200],
        "lastPrompt": (" ".join(re.sub(r"\[Attached file: /[^\]\n]*\]", "", last).split())[:200] or None if last else None),
        "entrypoint": entry,
        "modified": int(mtime * 1000),
        "size": size,
        "running": sid in running,
        "recent": now - mtime < 120,
    })
print(json.dumps(out))
`;

const sh = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

export function listSessionsCommand(limit = 40, includeAll = false, keepIds = []) {
  const n = Math.max(1, Math.min(200, Number.parseInt(limit, 10) || 40));
  const keep = keepIds.filter(id => UUID.test(id)).slice(-500).join(',');
  return `python3 -c ${sh(LIST_SCRIPT)} ${n} ${includeAll ? 1 : 0}${keep ? ` ${keep}` : ''}`;
}

export async function listClaudeSessions(conn, { limit, includeAll, keepIds = [] } = {}) {
  const { stdout, stderr } = await execCommand(conn, listSessionsCommand(limit, includeAll, keepIds));
  if (!stdout) {
    if (/python3: (command )?not found|No such file/i.test(stderr)) {
      throw new Error('Listing Claude sessions needs python3 on the device');
    }
    throw new Error(stderr.split('\n').pop() || 'No answer from the device');
  }
  const list = JSON.parse(stdout.split('\n').pop());
  return list.map(s => ({ ...s, active: Boolean(s.running || s.recent) }));
}

// The line typed into the device's login shell to reopen a conversation. The id and folder come from the
// browser, so the id must be a UUID and the folder is quoted: neither can be read as shell code.
export function resumeCommand({ id, cwd, fork = false } = {}) {
  if (typeof id !== 'string' || !UUID.test(id)) throw new Error('Invalid session id');
  if (typeof cwd !== 'string' || !cwd.startsWith('/') || /[\0\r\n]/.test(cwd)) throw new Error('Invalid folder');
  return `cd -- ${sh(cwd)} && claude --resume ${id}${fork ? ' --fork-session' : ''}`;
}
