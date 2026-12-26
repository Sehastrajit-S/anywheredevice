import { Client } from 'ssh2';
import { readFileSync } from 'fs';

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
    conn.on('error', reject);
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

export function listDirectories(conn, path, os) {
  if (os === 'windows') {
    const psCmd = `powershell -NoProfile -Command "Get-ChildItem -Path '${path}' -Directory | ForEach-Object { $_.FullName }"`;
    return execCommand(conn, psCmd).then(({ stdout }) => {
      return stdout.split(/\r?\n/).filter(Boolean).map(d => d.replace(/\\/g, '/'));
    });
  }
  return execCommand(conn, `ls -1dp ${path}/*/ 2>/dev/null || echo ""`).then(({ stdout }) => {
    return stdout.split('\n').filter(Boolean).map(d => d.replace(/\/$/, ''));
  });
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
