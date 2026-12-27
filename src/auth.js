import { execFile } from 'child_process';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { isIP } from 'net';

export const COOKIE_NAME = 'anyd_token';
const WHOIS_CACHE_MS = 60_000;
const MIN_TOKEN_LENGTH = 20;

// ANYD_TOKEN wins; otherwise a random token is created once and kept in a private file.
export function loadToken(path, envToken = process.env.ANYD_TOKEN) {
  if (envToken) {
    if (envToken.length < MIN_TOKEN_LENGTH) {
      throw new Error(`ANYD_TOKEN must be at least ${MIN_TOKEN_LENGTH} characters`);
    }
    return envToken;
  }
  if (existsSync(path)) {
    const saved = readFileSync(path, 'utf8').trim();
    if (saved.length >= MIN_TOKEN_LENGTH) return saved;
  }
  const token = randomBytes(32).toString('hex');
  writeFileSync(path, token + '\n', { mode: 0o600 });
  return token;
}

export function tokenMatches(given, expected) {
  if (typeof given !== 'string') return false;
  const hash = (s) => createHash('sha256').update(s).digest();
  return timingSafeEqual(hash(given), hash(expected));
}

function cookieToken(req) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === COOKIE_NAME) {
      try { return decodeURIComponent(part.slice(eq + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

// The Android app sends the token as `Authorization: Bearer <token>` instead of a cookie.
function bearerToken(req) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
  return m ? m[1] : null;
}

function cleanIp(ip) {
  return (ip || '').trim().replace(/^::ffff:/i, '');
}

function isLoopback(ip) {
  return ip === '::1' || (isIP(ip) === 4 && ip.startsWith('127.'));
}

// X-Forwarded-For is only believed when the connection comes from a proxy on this machine
// (tailscale serve, nginx), and only its last entry: the one that proxy added itself.
export function clientIp(req) {
  const peer = cleanIp(req.socket.remoteAddress);
  if (!isLoopback(peer)) return isIP(peer) ? peer : null;
  const last = cleanIp((req.headers['x-forwarded-for'] || '').split(',').pop());
  return isIP(last) && !isLoopback(last) ? last : null;
}

// Login name of the person whose device has this Tailscale IP, or null (not a peer, or a tagged device).
export function tailscaleLogin(ip) {
  return new Promise((resolve) => {
    execFile('tailscale', ['whois', '--json', ip], { timeout: 5000 }, (err, stdout) => {
      if (err) return resolve(null);
      try {
        const info = JSON.parse(stdout);
        resolve(info.Node?.Tags?.length ? null : info.UserProfile?.LoginName || null);
      } catch { resolve(null); }
    });
  });
}

function hostName(hostHeader) {
  try { return new URL(`http://${hostHeader}`).hostname.replace(/^\[|\]$/g, '').toLowerCase(); } catch { return null; }
}

export function createAuth({ token, allowedUsers = [], allowedOrigins = [], whois = tailscaleLogin }) {
  const users = new Set(allowedUsers.map(u => String(u).toLowerCase()));
  const origins = new Set(allowedOrigins.map(o => new URL(o).origin));
  const extraHosts = new Set([...origins].map(o => new URL(o).hostname));
  const cache = new Map();

  async function loginFor(ip) {
    const hit = cache.get(ip);
    if (hit && hit.until > Date.now()) return hit.login;
    const login = await whois(ip);
    if (cache.size > 1000) cache.clear();
    cache.set(ip, { login, until: Date.now() + WHOIS_CACHE_MS });
    return login;
  }

  return {
    // Unknown Host names are refused, which stops DNS rebinding.
    hostAllowed(req) {
      const name = hostName(req.headers.host);
      if (!name) return false;
      return name === 'localhost' || isIP(name) !== 0 || name.endsWith('.ts.net') || extraHosts.has(name);
    },

    // Browsers always send Origin on WebSockets and POSTs. It must be this site, or listed in allowedOrigins.
    // A request with no Origin but a valid bearer token is the app, not a browser: a web page cannot set an
    // Authorization header on a cross-site request without a CORS preflight, which this server never allows.
    originAllowed(req) {
      const { origin, host } = req.headers;
      if (!origin) {
        const given = bearerToken(req);
        return !!given && tokenMatches(given, token);
      }
      try {
        const url = new URL(origin);
        return url.host === host?.toLowerCase() || origins.has(url.origin);
      } catch { return false; }
    },

    async isAuthorized(req) {
      const given = cookieToken(req) || bearerToken(req);
      if (given && tokenMatches(given, token)) return true;
      if (users.size === 0) return false;
      const ip = clientIp(req);
      if (!ip) return false;
      const login = await loginFor(ip);
      return !!login && users.has(login.toLowerCase());
    },
  };
}
