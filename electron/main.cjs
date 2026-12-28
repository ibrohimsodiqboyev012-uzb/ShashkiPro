/*
 * Desktop shell: serves the built app from dist/ on a loopback port and
 * answers /api/coach for it, so the window works exactly like the dev server
 * but without Node being installed. The page never sees the key: it only calls
 * /api/coach.
 *
 * Keys are read from a `.env` file next to the executable (or in the app
 * folder). If the build was made with COACH_API, the app calls that hosted
 * endpoint instead and this local proxy is not used.
 */
const { app, BrowserWindow, shell } = require('electron');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const DEFAULTS = {
  groq: { baseUrl: 'https://api.groq.com/openai/v1', model: 'qwen/qwen3.8-27b' },
  gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.5-flash' },
  openai: { baseUrl: 'https://freebuff.com/api/v1/paid', model: 'gpt-4o-mini' },
};

const BUSY_MESSAGE = 'AI Ustoz hozir band, birozdan so‘ng qayta urinib ko‘ring.';
const NO_KEY_MESSAGE = 'AI Ustoz serverda hali sozlanmagan.';

/** Same idea as api/_coachCore.js: identical positions come from memory. */
const cache = new Map();
const CACHE_TTL_MS = Number(process.env.COACH_CACHE_TTL_MS) || 30 * 60 * 1000;
const CACHE_MAX = Number(process.env.COACH_CACHE_MAX) || 300;

const cacheKey = (body) => createHash('sha256').update(body).digest('hex');

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return hit.body;
}

function cacheSet(key, body) {
  cache.set(key, { body, at: Date.now() });
  while (cache.size > CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function envCandidates() {
  return [
    // portable builds unpack to a temp folder, so the .env sits next to the .exe
    process.env.PORTABLE_EXECUTABLE_DIR
      ? path.join(process.env.PORTABLE_EXECUTABLE_DIR, '.env')
      : null,
    path.join(path.dirname(process.execPath), '.env'),
    path.join(app.getAppPath(), '.env'),
    path.join(process.cwd(), '.env'),
  ].filter(Boolean);
}

function loadEnv() {
  const env = {};
  for (const file of envCandidates()) {
    try {
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, 'utf8');
      for (const line of text.split(/\r?\n/)) {
        const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
        if (!m || line.trim().startsWith('#')) continue;
        env[m[1]] = m[2].replace(/^["']|["']$/g, '').trim();
      }
    } catch {
      /* ignore unreadable env files */
    }
  }
  for (const key of [
    'GROQ_API_KEY',
    'GEMINI_API_KEY',
    'OPENAI_API_KEY',
    'CHAT_PROVIDER',
    'CHAT_MODEL',
    'CHAT_BASE_URL',
    'GEMINI_MODEL',
  ]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return env;
}

function resolveProvider(env) {
  const keys = {
    groq: env.GROQ_API_KEY || '',
    gemini: env.GEMINI_API_KEY || '',
    openai: env.OPENAI_API_KEY || '',
  };
  const wanted = (env.CHAT_PROVIDER || '').trim().toLowerCase();
  const picked = wanted && keys[wanted] ? wanted : Object.keys(DEFAULTS).find((k) => keys[k]);
  if (!picked) return null;
  return {
    name: picked,
    baseUrl: env.CHAT_BASE_URL || DEFAULTS[picked].baseUrl,
    model: env.CHAT_MODEL || DEFAULTS[picked].model,
    key: keys[picked],
  };
}

function serve(distDir, env) {
  const provider = resolveProvider(env);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');

    if (url.pathname === '/api/coach') {
      const json = (status, data) => {
        res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(data));
      };

      if (req.method === 'GET') {
        json(200, {
          llm: Boolean(provider),
          provider: provider ? provider.name : null,
          model: provider ? provider.model : null,
        });
        return;
      }
      if (!provider) {
        json(503, { error: NO_KEY_MESSAGE, code: 'no-key' });
        return;
      }
      if (req.method !== 'POST') {
        res.writeHead(405);
        res.end();
        return;
      }

      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 8_000_000) req.destroy();
      });
      req.on('end', async () => {
        const key = cacheKey(body);
        const hit = cacheGet(key);
        if (hit) {
          res.writeHead(200, { 'Content-Type': 'application/json', 'X-Coach-Cache': 'hit' });
          res.end(JSON.stringify(hit));
          return;
        }
        try {
          const payload = JSON.parse(body || '{}');
          payload.model = provider.model;
          const upstream = await fetch(provider.baseUrl + '/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + provider.key },
            body: JSON.stringify(payload),
          });
          const text = await upstream.text();
          if (upstream.status === 429) {
            json(429, { error: BUSY_MESSAGE, code: 'busy', retryAfter: 20 });
            return;
          }
          if (!upstream.ok) {
            console.error('[coach] upstream ' + upstream.status + ': ' + text.slice(0, 300));
            json(502, { error: 'Model xizmatida xatolik yuz berdi.', code: 'upstream' });
            return;
          }
          let parsed;
          try {
            parsed = JSON.parse(text);
          } catch {
            json(502, { error: 'Model javobini o‘qib bo‘lmadi.', code: 'bad-json' });
            return;
          }
          const content = parsed && parsed.choices && parsed.choices[0] && parsed.choices[0].message
            ? parsed.choices[0].message.content
            : null;
          if (typeof content !== 'string' || !content.trim()) {
            json(502, { error: 'Model bo‘sh javob qaytardi.', code: 'empty' });
            return;
          }
          cacheSet(key, parsed);
          res.writeHead(200, { 'Content-Type': 'application/json', 'X-Coach-Cache': 'miss' });
          res.end(text);
        } catch (err) {
          json(504, { error: 'Model bilan aloqa uzildi, qayta urinib ko‘ring.', code: 'network' });
        }
      });
      return;
    }

    const clean = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    let file = path.join(distDir, clean || 'index.html');
    if (!file.startsWith(distDir)) file = path.join(distDir, 'index.html');
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(distDir, 'index.html');
    try {
      const data = fs.readFileSync(file);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('not found');
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

app.whenReady().then(async () => {
  const distDir = path.join(app.getAppPath(), 'dist');
  const env = loadEnv();
  const { port } = await serve(distDir, env);
  const win = new BrowserWindow({
    width: 1280,
    height: 900,
    minWidth: 900,
    minHeight: 640,
    backgroundColor: '#0f1218',
    title: 'Shashki Pro',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  win.loadURL(`http://127.0.0.1:${port}/`);
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  app.on('window-all-closed', () => app.quit());
});
