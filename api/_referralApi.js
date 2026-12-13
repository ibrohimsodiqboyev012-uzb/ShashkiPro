/**
 * POST /api/referral — referal bonusini olish.
 *
 *   action: "claim" -> { ok, coins }   (tangalar `tg_coins` dan nolga tushadi)
 *
 * Kim: faqat imzosi tekshirilgan Telegram `initData` (`tg:<id>`).
 * Qurilma (localStorage) profili bonus olmaydi.
 */
import { claimCoins } from './_referral.js';
import { clientIp, rateLimit, readJson } from './_store.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method' });
  }
  const body = readJson(req, 4000);
  if (!body) return res.status(400).json({ ok: false, error: 'bad-json' });
  if (!rateLimit(`ref:${clientIp(req)}`, 120, 60 * 60 * 1000)) {
    return res.status(429).json({ ok: false, error: 'busy', message: 'Juda ko‘p so‘rov.' });
  }
  const action = String(body.action ?? 'claim').trim();
  if (action !== 'claim') return res.status(400).json({ ok: false, error: 'action' });
  const coins = await claimCoins(body.initData);
  return res.status(200).json({ ok: true, coins });
}
