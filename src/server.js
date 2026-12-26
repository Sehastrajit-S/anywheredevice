import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { loadDevices } from './config.js';
import { createConnection, execCommand, listDirectories } from './ssh.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 8895;

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

app.use(express.json());
app.use(express.static(resolve(__dirname, '..', 'public')));

function findDevice(name) {
  const devices = loadDevices();
  return devices.find(d => d.name === name);
}


app.get('/api/devices', (_req, res) => {
  try {
    const devices = loadDevices();
    const safe = devices.map(d => ({
      name: d.name,
      host: d.host,
      username: d.username,
      os: d.os || 'unknown',
      source: d.source || 'manual',
      online: d.online !== false,
      isSelf: d.isSelf || false,
      defaultDir: d.defaultDir || null,
    }));
    res.json(safe);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/dirs', async (req, res) => {
  const { deviceName, path: dirPath } = req.body;
  let conn;
  try {
    const device = findDevice(deviceName);
    if (!device) return res.status(404).json({ error: 'Device not found' });

    conn = await createConnection(device);
    const dirs = await listDirectories(conn, dirPath, device.os);
    conn.end();
    res.json({ dirs, current: dirPath });
  } catch (err) {
    conn?.end();
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/check-claude', async (req, res) => {
  const { deviceName } = req.body;
  let conn;
  try {
    const device = findDevice(deviceName);
    if (!device) return res.status(404).json({ error: 'Device not found' });

    const checkCmd = 'which claude 2>/dev/null || command -v claude 2>/dev/null || ' +
      'test -f "$HOME/.local/bin/claude" && echo "$HOME/.local/bin/claude" || ' +
      'test -f "/usr/local/bin/claude" && echo "/usr/local/bin/claude" || echo ""';

    conn = await createConnection(device);
    const { stdout } = await execCommand(conn, checkCmd);
    conn.end();
    res.json({ path: stdout.split('\n')[0] || null });
  } catch (err) {
    conn?.end();
    res.status(500).json({ error: err.message });
  }
});

wss.on('connection', (ws) => {
  let sshConn = null;
  let stream = null;

  ws.on('message', async (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === 'shell') {
      try {
        const device = findDevice(msg.device);
        if (!device) {
          ws.send(JSON.stringify({ type: 'error', data: 'Device not found' }));
          return;
        }

        const ptyOpts = { rows: msg.rows || 24, cols: msg.cols || 80, term: 'xterm-256color' };

        sshConn = await createConnection(device);

        sshConn.shell(ptyOpts, (err, s) => {
          if (err) {
            ws.send(JSON.stringify({ type: 'error', data: err.message }));
            return;
          }
          stream = s;
          ws.send(JSON.stringify({ type: 'connected' }));

          stream.on('data', (data) => {
            ws.send(JSON.stringify({ type: 'output', data: data.toString('base64') }));
          });

          stream.on('close', () => {
            ws.send(JSON.stringify({ type: 'disconnected' }));
            sshConn?.end();
            sshConn = null;
            stream = null;
          });
        });
      } catch (err) {
        ws.send(JSON.stringify({ type: 'error', data: err.message }));
      }
    }

    if (msg.type === 'input' && stream) {
      stream.write(Buffer.from(msg.data, 'base64'));
    }

    if (msg.type === 'resize') {
      if (stream) stream.setWindow(msg.rows, msg.cols, 0, 0);
    }

    if (msg.type === 'disconnect') {
      stream?.close();
      sshConn?.end();
      sshConn = null;
      stream = null;
    }
  });

  ws.on('close', () => {
    stream?.close();
    sshConn?.end();
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Sehas Server running at http://0.0.0.0:${PORT}`);
});
