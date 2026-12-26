import { Client } from 'ssh2';
import { readFileSync } from 'fs';
import { checkHostKey } from './hostkeys.js';

export function createConnection(device) {
  return new Promise((resolve, reject) => {
    const conn = new Client();

    const config = {
      host: device.host,
      port: device.port,
      username: device.username,
    };

    if (device.auth === 'password') {
      config.password = device.password;
    } else {
      config.privateKey = readFileSync(device.privateKey);
    }

    conn.on('ready', () => resolve(conn));
    let hostKeyError = null;
    config.hostVerifier = (key) => {
      hostKeyError = checkHostKey(device.host, device.port || 22, key);
      return !hostKeyError;
    };
    conn.on('error', (err) => reject(hostKeyError ? new Error(hostKeyError) : err));
    config.readyTimeout = 10000;
    conn.connect(config);
  });
}

export function execCommand(conn, command) {
  return new Promise((resolve, reject) => {
    conn.exec(command, (err, stream) => {
      if (err) return reject(err);
      let stdout = '';
      let stderr = '';
      stream.on('data', d => { stdout += d.toString(); });
      stream.stderr.on('data', d => { stderr += d.toString(); });
      stream.on('close', () => resolve({ stdout: stdout.trim(), stderr: stderr.trim() }));
    });
  });
}

// Paths come from the browser, so they must never be read as shell code.
export function listDirsCommand(path, os) {
  if (typeof path !== 'string' || !path || path.includes('\0')) throw new Error('Invalid path');
  if (os === 'windows') {
    const encoded = Buffer.from(path, 'utf16le').toString('base64');
    const script = "$ProgressPreference = 'SilentlyContinue'; " +
      `$p = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${encoded}')); ` +
      'Get-ChildItem -LiteralPath $p -Directory | ForEach-Object { $_.FullName }';
    return `powershell -NoProfile -EncodedCommand ${Buffer.from(script, 'utf16le').toString('base64')}`;
  }
  const home = path === '~' || path.startsWith('~/');
  const quoted = `'${(home ? path.slice(1) : path).replace(/'/g, `'\\''`)}'`;
  return `ls -1d -- ${home ? '"$HOME"' : ''}${quoted}/*/ 2>/dev/null || echo ""`;
}

export async function listDirectories(conn, path, os) {
  const windows = os === 'windows';
  const { stdout } = await execCommand(conn, listDirsCommand(path, os));
  return stdout.split(/\r?\n/).filter(Boolean).map(d => windows ? d.replace(/\\/g, '/') : d.replace(/\/+$/, ''));
}

export function spawnInteractiveShell(conn, cwd, claudeCommand) {
  return new Promise((resolve, reject) => {
    const cmd = `cd ${JSON.stringify(cwd)} && ${claudeCommand}`;

    conn.exec(cmd, { pty: {
      rows: process.stdout.rows || 24,
      cols: process.stdout.columns || 80,
      term: process.env.TERM || 'xterm-256color',
    }}, (err, stream) => {
      if (err) return reject(err);

      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdin.pipe(stream);
      stream.pipe(process.stdout);
      stream.stderr.pipe(process.stderr);

      const onResize = () => {
        stream.setWindow(
          process.stdout.rows || 24,
          process.stdout.columns || 80,
          0, 0
        );
      };
      process.stdout.on('resize', onResize);

      stream.on('close', () => {
        process.stdin.setRawMode(false);
        process.stdin.unpipe(stream);
        process.stdin.pause();
        process.stdout.removeListener('resize', onResize);
        resolve();
      });
    });
  });
}
