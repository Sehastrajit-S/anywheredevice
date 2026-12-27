#!/usr/bin/env node
// Adds (or removes) the Claude Code hooks that send "done" / "needs you" notifications to the Anywhere app:
// a Stop and a Notification hook in ~/.claude/settings.json running bin/anywhere-hook. A backup of the settings
// file is kept next to it before every change.
//   node bin/hooks.js install | remove | status
import { copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';

const HOOK = resolve(dirname(fileURLToPath(import.meta.url)), 'anywhere-hook');
const FILE = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json');
const EVENTS = ['Stop', 'Notification'];
const ours = (h) => typeof h?.command === 'string' && h.command.endsWith('/anywhere-hook');

const settings = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {};
const cmd = process.argv[2] || 'status';
const installed = () => EVENTS.filter(e => (settings.hooks?.[e] || []).some(g => (g.hooks || []).some(ours)));

function save() {
  if (existsSync(FILE)) copyFileSync(FILE, `${FILE}.bak-anywhere`);
  writeFileSync(`${FILE}.tmp`, JSON.stringify(settings, null, 2) + '\n', { mode: 0o600 });
  renameSync(`${FILE}.tmp`, FILE);
}

function strip() {
  for (const e of EVENTS) {
    const groups = (settings.hooks?.[e] || []).map(g => ({ ...g, hooks: (g.hooks || []).filter(h => !ours(h)) })).filter(g => g.hooks.length);
    if (!settings.hooks) continue;
    if (groups.length) settings.hooks[e] = groups; else delete settings.hooks[e];
  }
  if (settings.hooks && !Object.keys(settings.hooks).length) delete settings.hooks;
}

if (cmd === 'install') {
  strip();
  settings.hooks ||= {};
  for (const e of EVENTS) (settings.hooks[e] ||= []).push({ hooks: [{ type: 'command', command: HOOK, timeout: 5 }] });
  save();
  console.log(`Installed in ${FILE}: ${installed().join(', ')} -> ${HOOK}`);
} else if (cmd === 'remove') {
  strip();
  save();
  console.log(`Removed from ${FILE}`);
} else {
  const on = installed();
  console.log(on.length ? `Installed (${on.join(', ')}) in ${FILE}` : `Not installed in ${FILE}`);
}
