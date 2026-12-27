// Files attached from the phone. The app uploads each file in chunks (nginx refuses request bodies over 1 MB on
// this site), the server keeps them in a private temp folder until the chat turn that uses them, then copies them
// onto the device as ~/.cache/anywhere/uploads/<id>/<name>. The prompt names those paths and Claude opens them
// with its Read tool, which shows it images and PDFs as they are.
import { randomUUID } from 'crypto';
import { closeSync, createReadStream, mkdirSync, openSync, readdirSync, rmSync, statSync, writeSync } from 'fs';
import { tmpdir } from 'os';
import { basename, join } from 'path';

export const MAX_FILE = 25 * 1024 * 1024;
export const MAX_CHUNK = 768 * 1024;
export const MAX_FILES = 10;
const TTL = 60 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sh = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

const DIR = process.env.ANYD_UPLOADS || join(tmpdir(), `anywhere-uploads-${process.getuid?.() ?? 'u'}`);
const pending = new Map();   // id -> { name, size, mime, received, path, created }

function dir() {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  return DIR;
}

// A file name that is safe in a path and readable in the prompt: letters, digits and a few marks, no dot first.
export function safeName(name) {
  let n = basename(String(name || '')).normalize('NFC').replace(/[^\p{L}\p{N}._\-+()@ ]/gu, '_').replace(/\s+/g, ' ').trim();
  n = n.replace(/^[.\-\s]+/, '');
  if (n.length > 100) {
    const dot = n.lastIndexOf('.');
    const ext = dot > 0 && n.length - dot <= 10 ? n.slice(dot) : '';
    n = n.slice(0, 100 - ext.length) + ext;
  }
  return n || 'file';
}

export function startUpload({ name, size, mime } = {}) {
  sweep();
  const n = Number(size);
  if (!Number.isInteger(n) || n <= 0) throw new Error('Empty file');
  if (n > MAX_FILE) throw new Error(`Files up to ${MAX_FILE / 1024 / 1024} MB`);
  if (pending.size >= 50) throw new Error('Too many uploads at once');
  const id = randomUUID();
  const path = join(dir(), id);
  closeSync(openSync(path, 'wx', 0o600));
  pending.set(id, { name: safeName(name), size: n, mime: typeof mime === 'string' ? mime.slice(0, 100) : '', received: 0, path, created: Date.now() });
  return { id, chunk: MAX_CHUNK };
}

// Chunks arrive in order: offset must be where the last one ended (a retried chunk is accepted again).
export function writeChunk(id, offset, buf) {
  const u = pending.get(id);
  if (!u) throw new Error('Unknown upload');
  const off = Number(offset);
  if (!Buffer.isBuffer(buf) || !buf.length || buf.length > MAX_CHUNK) throw new Error('Bad chunk');
  if (!Number.isInteger(off) || off < 0 || off > u.received || off + buf.length > u.size) throw new Error('Chunk out of order');
  const fd = openSync(u.path, 'r+');
  try { writeSync(fd, buf, 0, buf.length, off); } finally { closeSync(fd); }
  u.received = Math.max(u.received, off + buf.length);
  return { received: u.received, complete: u.received === u.size };
}

// The finished uploads for a chat turn, in the order given. They stay until shipped (or expire).
export function takeUploads(ids) {
  if (ids === undefined || ids === null) return [];
  if (!Array.isArray(ids) || ids.length > MAX_FILES) throw new Error(`Up to ${MAX_FILES} files per message`);
  return ids.map((id) => {
    const u = typeof id === 'string' && UUID.test(id) ? pending.get(id) : null;
    if (!u) throw new Error('An attached file is missing. Attach it again.');
    if (u.received !== u.size) throw new Error(`${u.name} didn't finish uploading`);
    return { id, ...u };
  });
}

export function discard(id) {
  const u = pending.get(id);
  if (!u) return;
  pending.delete(id);
  rmSync(u.path, { force: true });
}

function sweep() {
  const now = Date.now();
  for (const [id, u] of pending) if (now - u.created > TTL) discard(id);
  // leftovers of an earlier run of the server
  try {
    for (const f of readdirSync(DIR)) {
      if (pending.has(f)) continue;
      const p = join(DIR, f);
      if (now - statSync(p).mtimeMs > TTL) rmSync(p, { force: true });
    }
  } catch { /* no folder yet */ }
}

export const DEVICE_DIR = '$HOME/.cache/anywhere/uploads';

// The command that stores one file on the device (stdin = its bytes) and prints the device's home folder.
// Folders of uploads older than 30 days are removed on the way.
export function storeCommand(id, name) {
  if (!UUID.test(id)) throw new Error('Invalid upload id');
  return `umask 077 && mkdir -p "${DEVICE_DIR}/${id}" && ` +
    `(find "${DEVICE_DIR}" -mindepth 1 -maxdepth 1 -type d -mtime +30 -exec rm -rf {} + 2>/dev/null; true) && ` +
    `cat > "${DEVICE_DIR}/${id}/"${sh(safeName(name))} && printf '%s\\n' "$HOME"`;
}

function execWithInput(conn, command, file) {
  return new Promise((resolve, reject) => {
    conn.exec(command, (err, stream) => {
      if (err) return reject(err);
      let out = '';
      let errText = '';
      stream.on('data', (d) => { out += d; });
      stream.stderr.on('data', (d) => { errText += d; });
      stream.on('close', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error(errText.trim() || `Copying the file failed (${code})`))));
      createReadStream(file).on('error', reject).pipe(stream);
    });
  });
}

// Copies the uploads onto the device; returns their paths there.
export async function shipToDevice(conn, files) {
  const paths = [];
  for (const f of files) {
    const home = (await execWithInput(conn, storeCommand(f.id, f.name), f.path)).split('\n').pop();
    if (!home.startsWith('/')) throw new Error('Copying the file failed');
    paths.push(`${home}/.cache/anywhere/uploads/${f.id}/${f.name}`);
    discard(f.id);
  }
  return paths;
}

// ---- prompt text: attached files are named on lines of their own at the end ----

const LINE = /^\[Attached file: (\/[^\]\n]+)\]$/;

export function withAttachments(text, paths) {
  const t = typeof text === 'string' ? text.trim() : '';
  if (!paths.length) return t;
  const intro = t || (paths.length === 1 ? 'Have a look at the attached file.' : 'Have a look at the attached files.');
  return `${intro}\n\n${paths.map(p => `[Attached file: ${p}]`).join('\n')}`;
}

// The other way round, for showing a sent message: { text, attachments: [{ name, path }] }.
export function splitAttachments(text) {
  const lines = String(text).split('\n');
  const files = [];
  while (lines.length && LINE.test(lines[lines.length - 1].trim())) {
    const path = LINE.exec(lines.pop().trim())[1];
    files.unshift({ name: basename(path), path });
  }
  if (!files.length) return { text: String(text), attachments: [] };
  return { text: lines.join('\n').trim(), attachments: files };
}

// Only files this feature stored may be read back (thumbnails in the app).
export function isUploadPath(p) {
  return typeof p === 'string' && !/[\0\n]/.test(p) && !p.split('/').includes('..') &&
    /^\/.+\/\.cache\/anywhere\/uploads\/[0-9a-f-]{36}\/[^/]+$/i.test(p) && UUID.test(p.split('/').slice(-2)[0]);
}

export function mimeFor(name) {
  const ext = String(name).toLowerCase().split('.').pop();
  return { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', pdf: 'application/pdf' }[ext]
    || 'application/octet-stream';
}
