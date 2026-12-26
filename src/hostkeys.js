import { createHash } from 'crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const DEFAULT_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '..', '.known_hosts.json');

export function fingerprint(key) {
  return 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
}

// Trust on first use: remember a host's key the first time, refuse it if it ever changes.
// Returns null when the key is fine, or the reason it was refused.
export function checkHostKey(host, port, key, path = process.env.ANYD_KNOWN_HOSTS || DEFAULT_PATH) {
  const id = `${host}:${port}`;
  const seen = fingerprint(key);
  let known = {};
  try {
    if (existsSync(path)) known = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    return `Cannot read ${path}: ${err.message}`;
  }

  if (Object.hasOwn(known, id)) {
    if (known[id] === seen) return null;
    return `HOST KEY CHANGED for ${id}. Expected ${known[id]}, got ${seen}. Someone may be intercepting the ` +
      `connection. If the device was reinstalled, remove its line from ${path} and reconnect.`;
  }

  known[id] = seen;
  try {
    writeFileSync(`${path}.tmp`, JSON.stringify(known, null, 2) + '\n', { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  } catch (err) {
    return `Cannot save host key to ${path}: ${err.message}`;
  }
  return null;
}
