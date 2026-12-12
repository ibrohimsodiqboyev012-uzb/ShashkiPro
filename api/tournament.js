/**
 * POST /api/tournament — Arena turnirlari.
 *
 *   action: "info"      { tournament? } -> { ok, tournament, badges }
 *   action: "join"      { tournament }  -> { ok, tournament }
 *   action: "standings" { tournament }  -> { ok, standings }
 *
 * Har so'rovda `maintain()` ishlaydi: haftalik turnir yaratiladi va tugagan
 * turnirlar yopiladi (mukofot + e'lon). O'yin xonasi `api/pvp.js` dagi
 * `action: "arena"` orqali ochiladi.
 */
import { normalizeRegion } from './_regions.js';
import { clientIp, rateLimit, readJson } from './_store.js';
import { verifyInitData } from './_tg.js';
import {
  currentTournament,
  joinTournament,
  maintain,
  standingsOf,
  tournamentById,
  tournamentView,
  userBadges,
} from './_tournament.js';

function cleanName(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .trim()
    .slice(0, 40);
}

function identify(body) {
  const verified = body.initData ? verifyInitData(String(body.initData)) : null;
  if (verified?.user?.id) {
    const name =
      cleanName([verified.user.first_name, verified.user.last_name].filter(Boolean).join(' ')) ||
      (verified.user.username ? `@${verified.user.username}` : 'O‘yinchi');
    return { pid: `tg:${verified.user.id}`, name, userId: String(verified.user.id) };
  }
  const raw = String(body.pid ?? '')
    .replace(/[^a-zA-Z0-9-]/g, '')
    .slice(0, 40);
  if (!raw) return null;
  return { pid: `dev:${raw}`, name: cleanName(body.name) || 'O‘yinchi', userId: null };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method' });
  }

  const body = readJson(req, 4000);
  if (!body) return res.status(400).json({ ok: false, error: 'bad-json' });

  if (!rateLimit(`arena:${clientIp(req)}`, 600, 10 * 60 * 1000)) {
    return res.status(429).json({ ok: false, error: 'busy', message: 'Juda ko‘p so‘rov.' });
  }

  const me = identify(body);
  const action = String(body.action ?? 'info').trim();
  await maintain();

  if (action === 'info') {
    const tournament = body.tournament ? await tournamentById(body.tournament) : await currentTournament();
    return res.status(200).json({
      ok: true,
      tournament: await tournamentView(tournament, me?.pid),
      badges: me ? await userBadges(me.pid) : [],
    });
  }

  if (action === 'join') {
    if (!me) return res.status(401).json({ ok: false, error: 'who', message: 'Kimligingiz aniqlanmadi.' });
    const id = String(body.tournament ?? '').trim();
    const result = await joinTournament(id, me.pid, me.name, normalizeRegion(body.region));
    if (!result.ok) return res.status(409).json({ ok: false, error: result.error, message: result.message });
    const tournament = await tournamentById(id);
    return res.status(200).json({ ok: true, tournament: await tournamentView(tournament, me.pid) });
  }

  if (action === 'standings') {
    const id = String(body.tournament ?? '').trim();
    const standings = await standingsOf(id, 50);
    return res.status(200).json({ ok: true, standings });
  }

  return res.status(400).json({ ok: false, error: 'action' });
}
