import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { coachChat, coachStatus } from './api/_coachCore.js';

/**
 * Ustoz AI dev proksisi: brauzer `/api/coach` ga murojaat qiladi, kalit esa
 * faqat dev serverni ishga tushirgan odamning `.env` faylida qoladi.
 * Ishlab chiqarishda xuddi shu yo‘lni `api/coach.js` (Vercel) bajaradi.
 *
 * Kalit bundle ichiga HECH QACHON yozilmaydi: `.apk` ham, `.exe` ham faqat
 * `COACH_API` (yoki o‘z domenidagi) `/api/coach` manziliga murojaat qiladi.
 *
 * `.env`:
 *   GEMINI_API_KEY  (majburiy — faqat serverda)
 *   GEMINI_MODEL    (ixtiyoriy)
 *   COACH_API       (ixtiyoriy: ilova boshqa domendagi serverga murojaat qilsin)
 */

function coachApi(env: Record<string, string>): Plugin {
  return {
    name: 'coach-api',
    configureServer(server) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      server.middlewares.use('/api/coach', async (req: any, res: any) => {
        const merged: Record<string, string | undefined> = { ...process.env, ...env };
        res.setHeader('Cache-Control', 'no-store');

        if (req.method === 'GET') {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(coachStatus(merged)));
          return;
        }
        if (req.method !== 'POST') {
          res.statusCode = 405;
          res.end();
          return;
        }

        let body = '';
        req.on('data', (chunk: { toString: () => string }) => {
          body += chunk.toString();
          if (body.length > 8_000_000) req.destroy();
        });
        req.on('end', async () => {
          let payload: unknown;
          try {
            payload = JSON.parse(body || '{}');
          } catch {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: 'JSON tanasi noto‘g‘ri.', code: 'bad-request' }));
            return;
          }
          const result = await coachChat(payload, merged);
          res.statusCode = result.status;
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('X-Coach-Cache', result.cached ? 'hit' : 'miss');
          if (result.provider) res.setHeader('X-Coach-Provider', result.provider);
          res.end(JSON.stringify(result.body));
        });
      });
    },
  };
}

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, '.', '');
  const coachApiUrl = (process.env.COACH_API || env.COACH_API || '').trim() || null;
  if (command === 'build' && coachApiUrl) {
    console.log(`[coach] ilova serverga ulanadi: ${coachApiUrl}`);
  }
  return {
    plugins: [react(), coachApi(env)],
    server: { host: '127.0.0.1', port: 5173 },
    define: {
      __COACH_API__: JSON.stringify(coachApiUrl),
    },
  };
});
