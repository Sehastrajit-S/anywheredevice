import { readFileSync, existsSync } from 'fs';
import { parse } from 'yaml';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { homedir } from 'os';
import { getTailscaleDevices } from './tailscale.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = process.env.ANYD_CONFIG || resolve(__dirname, '..', 'devices.yaml');

function loadYamlDevices() {
  if (!existsSync(CONFIG_PATH)) return { devices: [], defaults: {} };

  const raw = readFileSync(CONFIG_PATH, 'utf8');
  const config = parse(raw) || {};

  const devices = (config.devices || []).map(d => ({
    ...d,
    port: d.port || 22,
    auth: d.auth || 'key',
    privateKey: d.privateKey ? d.privateKey.replace(/^~/, homedir()) : undefined,
    source: 'manual',
  }));

  return { devices, defaults: config.defaults || {} };
}

// Settings for the web server (`web:` in devices.yaml).
export function loadWebConfig() {
  const web = existsSync(CONFIG_PATH) ? parse(readFileSync(CONFIG_PATH, 'utf8'))?.web || {} : {};
  return { ...web, allowedUsers: web.allowedUsers || [], allowedOrigins: web.allowedOrigins || [] };
}

export function loadDevices() {
  const { devices: manualDevices, defaults } = loadYamlDevices();
  const tailscaleDevices = getTailscaleDevices();

  const manualHosts = new Set(manualDevices.map(d => d.host));

  const merged = [...manualDevices];

  for (const td of tailscaleDevices) {
    if (manualHosts.has(td.host)) continue;

    const override = manualDevices.find(m => m.name === td.name);
    if (override) continue;

    merged.push({
      ...td,
      username: td.username || defaults.username || null,
      privateKey: (td.privateKey || defaults.privateKey || '~/.ssh/id_ed25519').replace(/^~/, homedir()),
      defaultDir: td.defaultDir || defaults.defaultDir || null,
    });
  }

  const usable = merged.filter(d => d.username);

  if (usable.length === 0) {
    throw new Error('No devices found. Run `anyd` to set up, or add devices to devices.yaml');
  }

  return usable;
}
