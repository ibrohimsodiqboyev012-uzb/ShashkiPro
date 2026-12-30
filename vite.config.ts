import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { coachChat, coachStatus } from './api/_coachCore.js';
import { coachAccess } from './api/_coachAccess.js';
import feedbackHandler from './api/_feedback.js';
import premiumHandler from './api/_premiumApi.js';
import promoHandler from './api/_promo.js';
import referralHandler from './api/_referralApi.js';
import adminHandler from './api/_admin.js';
import pvpHandler from './api/_pvp.js';
import leaderboardHandler from './api/_leaderboard.js';
import tournamentHandler from './api/_tournamentApi.js';
import tvHandler from './api/_tv.js';
import walletHandler from './api/_walletApi.js';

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
          // Ishlab chiqarishdagi kabi: PREMIUM cheksiz, bepulga kuniga 1 ta.
          const access = await coachAccess(payload as { pid?: string; initData?: string; extra?: boolean });
          if (!access.allowed) {
            res.statusCode = 403;
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify(
                access.code === 'daily-limit'
                  ? {
                      error: 'Bugungi bepul tahlil tugadi. Tanga evaziga qo‘shimcha tahlil oching yoki PREMIUM oling.',
                      code: 'daily-limit',
                      isPremium: false,
                      dailyLimit: access.quota?.limit ?? 1,
                      used: access.quota?.used ?? 1,
                    }
                  : {
                      error: 'Bu funksiya PREMIUM obunasiga kiradi.',
                      code: 'premium',
                      isPremium: false,
                    },
              ),
            );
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

/**
 * Dev serverda `/api/feedback` va `/api/promo` ni Vercel funksiyalari bilan
 * bir xil ishlatadi — qo'shimcha server kerak emas.
 */
function apiRoutes(): Plugin {
  const routes: Record<string, (req: never, res: never) => unknown> = {
    '/api/feedback': feedbackHandler as never,
    '/api/premium': premiumHandler as never,
    '/api/promo': promoHandler as never,
    '/api/referral': referralHandler as never,
    '/api/admin': adminHandler as never,
    '/api/pvp': pvpHandler as never,
    '/api/leaderboard': leaderboardHandler as never,
    '/api/tournament': tournamentHandler as never,
    '/api/tv': tvHandler as never,
    '/api/wallet': walletHandler as never,
  };

  return {
    name: 'api-routes',
    configureServer(server) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      server.middlewares.use(async (req: any, res: any, next: any) => {
        const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname.replace(/\/+$/, '');
        const handler = routes[pathname];
        if (!handler) return next();

        let body = '';
        for await (const chunk of req) body += chunk.toString();

        const shimReq = { method: req.method, url: req.url, headers: req.headers, body, socket: req.socket };
        const shimRes = {
          statusCode: 200,
          setHeader: (key: string, value: string) => res.setHeader(key, value),
          status(code: number) {
            this.statusCode = code;
            return this;
          },
          json(data: unknown) {
            res.statusCode = this.statusCode;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(data));
          },
        };

        try {
          await handler(shimReq as never, shimRes as never);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: false, error: String(err) }));
        }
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
  // Vercel funksiyalari `process.env` dan o'qiydi: dev'da `.env` ni shu yerga ko'chiramiz.
  for (const [key, value] of Object.entries(env)) {
    if (process.env[key] === undefined) process.env[key] = value;
  }

  return {
    plugins: [react(), coachApi(env), apiRoutes()],
    server: { host: '127.0.0.1', port: 5173 },
    define: {
      __COACH_API__: JSON.stringify(coachApiUrl),
    },
  };
});
