/**
 * POST /api/tournament — Arena turnirlari.
 *
 *   action: "info"      { tournament? } -> { ok, tournament, badges }
 *   action: "join"      { tournament }  -> { ok, tournament }
 *   action: "standings" { tournament }  -> { ok, standings }
 *   action: "results"                    -> { ok, results }  (oxirgi 72 soat)
 *
 * Har so'rovda `maintain()` ishlaydi: haftalik turnir yaratiladi va tugagan
 * turnirlar yopiladi (mukofot + e'lon). O'yin xonasi `api/pvp.js` dagi
 * `action: "arena"` orqali ochiladi.
 */
import { normalizeRegion } from './_regions.js';
import { clientIp, rateLimit, readJson } from './_store.js';
import { tgPlayer } from './_tg.js';
import {
  currentMonthly,
  currentTournament,
  upcomingTournaments,
  joinTournament,
  maintain,
  standingsOf,
  tournamentById,
  recentResults,
  tournamentView,
  userBadges,
} from './_tournament.js';

function cleanName(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .trim()
    .slice(0, 40);
}

/** Faqat Telegram profili (`tg:<id>`): mehmon turnirga qo'shilmaydi. */
function identify(body) {
  const player = tgPlayer(body.initData);
  return player ? { ...player, userId: player.userId } : null;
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
    const monthly = await currentMonthly();
    const shown = new Set();
    if (tournament) shown.add(tournament.id);
    if (monthly) shown.add(monthly.id);
    const upcoming = (await upcomingTournaments()).filter((t) => !shown.has(t.id));
    return res.status(200).json({
      ok: true,
      tournament: await tournamentView(tournament, me?.pid),
      monthly: monthly && monthly.id !== tournament?.id ? await tournamentView(monthly, me?.pid) : null,
      upcoming: await Promise.all(upcoming.map((t) => tournamentView(t, me?.pid))),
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

  if (action === 'results') {
    return res.status(200).json({ ok: true, results: await recentResults(10) });
  }

  return res.status(400).json({ ok: false, error: 'action' });
}
