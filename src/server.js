import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { loadDevices, loadWebConfig } from './config.js';
import { createConnection, execCommand, listDirectories } from './ssh.js';
import { listClaudeSessions, resumeCommand } from './claude-sessions.js';
import { readTranscript, runTurn } from './chat.js';
import { appChatIds, rememberAppChat } from './app-chats.js';
import { COOKIE_NAME, createAuth, loadToken, tokenMatches } from './auth.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = resolve(__dirname, '..', 'public');
const web = loadWebConfig();
const PORT = process.env.PORT || web.port || 8895;
const HOST = process.env.HOST || web.host || '127.0.0.1';
const COOKIE_DAYS = 30;

const token = loadToken(resolve(__dirname, '..', '.web-token'));
const auth = createAuth({ token, allowedUsers: web.allowedUsers, allowedOrigins: web.allowedOrigins });

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  });
  if (!auth.hostAllowed(req)) {
    return res.status(403).json({ error: 'Unknown host name. Add this address to web.allowedOrigins in devices.yaml.' });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD' && !auth.originAllowed(req)) {
    return res.status(403).json({ error: 'Cross-site request refused' });
  }
  next();
});
app.use(express.json());

app.get('/login', (_req, res) => res.sendFile(resolve(PUBLIC_DIR, 'login.html')));

app.post('/login', (req, res) => {
  if (!tokenMatches(req.body?.token, token)) return res.status(401).json({ error: 'Wrong token' });
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: req.headers['x-forwarded-proto'] === 'https',
    maxAge: COOKIE_DAYS * 24 * 60 * 60 * 1000,
  });
  res.json({ ok: true });
});

// Everything below needs a signed-in user.
app.use((req, res, next) => {
  auth.isAuthorized(req).then((ok) => {
    if (ok) return next();
    if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Not signed in' });
    res.redirect('/login');
  }).catch(next);
});

app.use(express.static(PUBLIC_DIR));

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

// Claude Code conversations saved on a device, newest first (includes the desktop app's SSH sessions).
app.post('/api/claude-sessions', async (req, res) => {
  const { deviceName, limit, includeAll } = req.body || {};
  let conn;
  try {
    const device = findDevice(deviceName);
    if (!device) return res.status(404).json({ error: 'Device not found' });
    if (device.os === 'windows') return res.status(400).json({ error: 'Claude sessions are listed on Linux and macOS devices only' });

    conn = await createConnection(device);
    const sessions = await listClaudeSessions(conn, { limit, includeAll: includeAll === true, keepIds: appChatIds() });
    conn.end();
    res.json({ sessions });
  } catch (err) {
    conn?.end();
    res.status(500).json({ error: err.message });
  }
});

// One conversation as chat messages, for the Android app.
app.post('/api/claude-transcript', async (req, res) => {
  const { deviceName, id, limit } = req.body || {};
  let conn;
  try {
    const device = findDevice(deviceName);
    if (!device) return res.status(404).json({ error: 'Device not found' });
    if (device.os === 'windows') return res.status(400).json({ error: 'Claude sessions are listed on Linux and macOS devices only' });

    conn = await createConnection(device);
    const transcript = await readTranscript(conn, id, limit);
    conn.end();
    res.json(transcript);
  } catch (err) {
    conn?.end();
    res.status(500).json({ error: err.message });
  }
});

function refuseUpgrade(socket, status) {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

server.on('upgrade', async (req, socket, head) => {
  socket.on('error', () => socket.destroy());
  try {
    if (req.url.split('?')[0] !== '/ws') return refuseUpgrade(socket, '404 Not Found');
    if (!auth.hostAllowed(req) || !auth.originAllowed(req)) return refuseUpgrade(socket, '403 Forbidden');
    if (!(await auth.isAuthorized(req))) return refuseUpgrade(socket, '401 Unauthorized');
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  } catch {
    socket.destroy();
  }
});

wss.on('connection', (ws) => {
  let sshConn = null;
  let stream = null;
  let started = false;

  const send = (msg) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg)); };

  async function openShell(msg) {
    const device = findDevice(msg.device);
    if (!device) throw new Error('Device not found');
    // Reopen a Claude Code conversation: typed into the login shell so PATH and the user's profile apply,
    // and the shell stays open after Claude exits.
    const resume = msg.resume ? resumeCommand(msg.resume) : null;
    if (resume && device.os === 'windows') throw new Error('Resuming Claude sessions needs a Linux or macOS device');

    sshConn = await createConnection(device);
    if (ws.readyState !== ws.OPEN) return sshConn.end();   // browser left while connecting

    const ptyOpts = { rows: msg.rows || 24, cols: msg.cols || 80, term: 'xterm-256color' };
    sshConn.shell(ptyOpts, (err, s) => {
      if (err) return send({ type: 'error', data: err.message });
      stream = s;
      send({ type: 'connected' });
      if (resume) stream.write(`${resume}\r`);
      stream.on('data', (data) => send({ type: 'output', data: data.toString('base64') }));
      stream.on('close', () => {
        send({ type: 'disconnected' });
        sshConn?.end();
        sshConn = null;
        stream = null;
      });
    });
  }

  // One turn of a Claude Code conversation, streamed as events (Android app). msg.session = { id, cwd, fork }
  // to continue a chat, or msg.cwd alone to start a new one there.
  let chat = null;
  async function runChat(msg) {
    const device = findDevice(msg.device);
    if (!device) throw new Error('Device not found');
    if (device.os === 'windows') throw new Error('Claude chats need a Linux or macOS device');
    const target = msg.session ? { id: msg.session.id, cwd: msg.session.cwd, fork: msg.session.fork === true } : { cwd: msg.cwd };

    sshConn = await createConnection(device);
    if (ws.readyState !== ws.OPEN) return;
    await runTurn(sshConn, { ...target, text: msg.text }, (ev) => {
      if (ev.type === 'session' && (!target.id || target.fork)) rememberAppChat(ev.id);
      send({ type: 'chat', event: ev });
    }, (handle) => { chat = handle; });
  }

  ws.on('error', () => ws.terminate());

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'shell' && !started) {              // one shell per socket
      started = true;
      openShell(msg).catch((err) => send({ type: 'error', data: err.message }));
    } else if (msg.type === 'chat' && !started) {        // one chat turn at a time per socket
      started = true;
      runChat(msg)
        .catch((err) => send({ type: 'error', data: err.message }))
        .finally(() => { started = false; chat = null; sshConn?.end(); sshConn = null; send({ type: 'done' }); });
    } else if (msg.type === 'stop') {
      chat?.stop();
    } else if (msg.type === 'input' && stream && typeof msg.data === 'string') {
      stream.write(Buffer.from(msg.data, 'base64'));
    } else if (msg.type === 'resize' && stream && Number.isInteger(msg.rows) && Number.isInteger(msg.cols)) {
      stream.setWindow(msg.rows, msg.cols, 0, 0);
    } else if (msg.type === 'disconnect') {
      ws.close();
    }
  });

  // A chat turn is not stopped when the socket drops (phones cut connections when the app goes to the
  // background): Claude finishes the reply into the transcript, which the app reloads. Only `stop` ends it.
  ws.on('close', () => {
    stream?.close();
    if (!chat) sshConn?.end();          // a running chat turn ends its own connection when Claude exits
  });
});

server.listen(PORT, HOST, () => {
  const { port } = server.address();
  const shown = ['127.0.0.1', '0.0.0.0', '::', '::1'].includes(HOST) ? 'localhost' : HOST;
  console.log(`AnywhereDevice listening on ${HOST}:${port}`);
  console.log(`Sign in: http://${shown}:${port}/login#${encodeURIComponent(token)}`);
  if (web.allowedUsers.length) console.log(`Tailscale users allowed without a token: ${web.allowedUsers.join(', ')}`);
});
