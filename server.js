import { exec } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { ROOT, PORT, ORIGIN, config } from './lib/config.js';
import { authUrl, finishAuth, getEvents, getUnreadCount, isConnected } from './lib/google.js';
import { attach } from './lib/live.js';
import { readWorks } from './lib/works.js';

const STATIC = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/style.css': ['public/style.css', 'text/css; charset=utf-8'],
  '/app.js': ['public/app.js', 'text/javascript; charset=utf-8'],
  '/mic-worklet.js': ['public/mic-worklet.js', 'text/javascript; charset=utf-8'],
};
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const ORIGINS = new Set([...HOSTS].map((h) => `http://${h}`));

const HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  // YouTube's player refuses to run without a referrer.
  'referrer-policy': 'strict-origin-when-cross-origin',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; connect-src 'self' ws://localhost:5180 ws://127.0.0.1:5180; frame-src https://www.youtube-nocookie.com; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

function reply(res, status, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { ...HEADERS, 'content-type': type });
  res.end(body);
}

function redirect(res, location) {
  res.writeHead(302, { ...HEADERS, location });
  res.end();
}

const settle = async (fn) => {
  try {
    return { value: await fn() };
  } catch (err) {
    return { error: err.message };
  }
};

function localDate(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function state() {
  const c = config();
  const connected = isConnected();
  const [works, meetings, unread] = await Promise.all([
    settle(() => readWorks()),
    connected ? settle(() => getEvents(localDate())) : {},
    connected ? settle(getUnreadCount) : {},
  ]);
  return {
    today: localDate(),
    missing: [
      !c.geminiKey && 'GEMINI_API_KEY',
      !c.clientId && 'GOOGLE_CLIENT_ID',
      !c.clientSecret && 'GOOGLE_CLIENT_SECRET',
      !c.youtubeKey && 'YOUTUBE_API_KEY',
    ].filter(Boolean),
    google: isConnected(), // checked again: an expired sign-in is removed above
    works,
    meetings,
    unread,
  };
}

const server = http.createServer(async (req, res) => {
  // Blocks other sites from reaching this server through DNS rebinding.
  if (!HOSTS.has(req.headers.host)) return reply(res, 403, 'Forbidden');
  if (req.method !== 'GET') return reply(res, 405, 'Method not allowed');
  let pathname = '';
  try {
    const url = new URL(req.url, ORIGIN);
    pathname = url.pathname;
    if (STATIC[pathname]) {
      const [file, type] = STATIC[pathname];
      return reply(res, 200, fs.readFileSync(path.join(ROOT, file)), type);
    }
    const font = /^\/fonts\/(baloo-chettan-2|manjari)\/([a-z0-9-]+\.woff2)$/.exec(pathname);
    if (font) {
      const file = path.join(ROOT, 'node_modules', '@fontsource', font[1], 'files', font[2]);
      return reply(res, 200, fs.readFileSync(file), 'font/woff2');
    }
    if (pathname === '/api/state') return reply(res, 200, JSON.stringify(await state()), 'application/json');
    if (pathname === '/auth/google') return redirect(res, authUrl());
    if (pathname === '/auth/callback') {
      const refused = url.searchParams.get('error');
      if (refused) throw new Error(`Google sign-in stopped: ${refused}`);
      await finishAuth(url.searchParams.get('code'), url.searchParams.get('state'));
      return redirect(res, '/');
    }
    reply(res, 404, 'Not found');
  } catch (err) {
    if (pathname.startsWith('/auth/')) return redirect(res, `/?notice=${encodeURIComponent(err.message)}`);
    reply(res, err.code === 'ENOENT' ? 404 : 500, err.message);
  }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
server.on('upgrade', (req, socket, head) => {
  // Browsers let any site open a WebSocket to localhost, so check who is asking.
  if (req.url !== '/live' || !HOSTS.has(req.headers.host) || !ORIGINS.has(req.headers.origin)) {
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => attach(ws));
});

const openBrowser = () => {
  if (process.argv.includes('--open') && process.platform === 'win32') exec(`start "" ${ORIGIN}`);
};

server.on('error', (err) => {
  if (err.code !== 'EADDRINUSE') throw err;
  console.log(`Port ${PORT} is in use. Kuttappan is probably already running at ${ORIGIN}`);
  openBrowser();
  process.exitCode = 1;
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Kuttappan is ready at ${ORIGIN}  (Ctrl+C to stop)`);
  openBrowser();
});
