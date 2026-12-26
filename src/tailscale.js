import { execSync } from 'child_process';

const SSH_CAPABLE_OS = new Set(['linux', 'windows', 'macos', 'freebsd']);

export function getTailscaleDevices() {
  try {
    const raw = execSync('tailscale status --json', { encoding: 'utf8', timeout: 10000 });
    const status = JSON.parse(raw);
    const selfHost = status.Self?.HostName;
    const peers = status.Peer || {};
    const devices = [];

    for (const [id, peer] of Object.entries(peers)) {
      if (!peer.Online) continue;
      if (peer.HostName === selfHost) continue;

      const ip = peer.TailscaleIPs?.[0];
      if (!ip) continue;

      const os = (peer.OS || 'unknown').toLowerCase();
      if (!SSH_CAPABLE_OS.has(os)) continue;

      devices.push({
        name: peer.HostName || peer.DNSName?.split('.')[0] || ip,
        host: ip,
        port: 22,
        username: null,
        auth: 'key',
        privateKey: '~/.ssh/id_ed25519',
        defaultDir: null,
        source: 'tailscale',
        os: peer.OS || 'unknown',
        online: peer.Online,
        isSelf: false,
      });
    }

    return devices;
  } catch {
    return [];
  }
}
