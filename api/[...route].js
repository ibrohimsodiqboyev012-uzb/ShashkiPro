import adminHandler from './_admin.js';
import coachHandler from './_coach.js';
import feedbackHandler from './_feedback.js';
import healthHandler from './_health.js';
import leaderboardHandler from './_leaderboard.js';
import premiumHandler from './_premiumApi.js';
import promoHandler from './_promo.js';
import pvpHandler from './_pvp.js';
import referralHandler from './_referralApi.js';
import tournamentHandler from './_tournamentApi.js';
import tvHandler from './_tv.js';
import walletHandler from './_walletApi.js';
import tgWebhookHandler from './_tgWebhook.js';
import cronHandler from './_cron.js';

const ROUTES = {
  '/api/admin': adminHandler,
  '/api/coach': coachHandler,
  '/api/feedback': feedbackHandler,
  '/api/health': healthHandler,
  '/api/leaderboard': leaderboardHandler,
  '/api/premium': premiumHandler,
  '/api/promo': promoHandler,
  '/api/pvp': pvpHandler,
  '/api/referral': referralHandler,
  '/api/tournament': tournamentHandler,
  '/api/tv': tvHandler,
  '/api/wallet': walletHandler,
  '/api/webhook': tgWebhookHandler,
  '/api/tg/webhook': tgWebhookHandler,
  '/api/tg/cron': cronHandler,
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname.replace(/\/+$/, '');
  const fn = ROUTES[pathname];
  if (!fn) {
    return res.status(404).json({ ok: false, error: 'not-found', path: pathname });
  }
  try {
    return await fn(req, res);
  } catch (err) {
    console.error('router error:', err);
    if (!res.headersSent) {
      return res.status(500).json({ ok: false, error: 'server-error' });
    }
  }
}
