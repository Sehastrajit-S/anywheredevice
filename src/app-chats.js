// Ids of the chats started from the Android app. `claude -p` marks its sessions as headless runs, which the
// session list hides; these are listed anyway. Kept in a private file next to the server.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PATH = process.env.ANYD_APP_CHATS || resolve(dirname(fileURLToPath(import.meta.url)), '..', '.app-chats.json');

export function appChatIds() {
  try { return existsSync(PATH) ? JSON.parse(readFileSync(PATH, 'utf8')) : []; } catch { return []; }
}

export function rememberAppChat(id) {
  const ids = appChatIds();
  if (ids.includes(id)) return;
  ids.push(id);
  writeFileSync(`${PATH}.tmp`, JSON.stringify(ids.slice(-500)) + '\n', { mode: 0o600 });
  renameSync(`${PATH}.tmp`, PATH);
}
