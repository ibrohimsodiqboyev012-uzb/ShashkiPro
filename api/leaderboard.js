/**
 * POST /api/leaderboard — reyting jadvallari.
 *
 *   action: "profile" { name, region }        -> nom va hududni saqlaydi
 *   action: "top"     { region?, limit? }     -> Top-100 (yoki hudud bo'yicha)
 *   action: "regions"                         -> viloyatlar jangi
 *
 * Har bir o'yinchining nomi va hududi `pvp_ratings` jadvalida turadi.
 */
import { normalizeRegion, REGIONS } from './_regions.js';
import { clientIp, rateLimit, readJson, sql, storeReady } from './_store.js';
import { verifyInitData } from './_tg.js';

const START_ELO = 1000;

function cleanName(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

function identify(body) {
  const verified = body.initData ? verifyInitData(String(body.initData)) : null;
  if (verified?.user?.id) {
    const name =
      cleanName([verified.user.first_name, verified.user.last_name].filter(Boolean).join(' ')) ||
      (verified.user.username ? `@${verified.user.username}` : 'O‘yinchi');
    return { pid: `tg:${verified.user.id}`, name };
  }
  const raw = String(body.pid ?? '')
    .replace(/[^a-zA-Z0-9-]/g, '')
    .slice(0, 40);
  if (!raw) return null;
  return { pid: `dev:${raw}`, name: cleanName(body.name) || 'O‘yinchi' };
}

let schemaDone = false;

async function ready() {
  if (!storeReady()) return false;
  if (schemaDone) return true;
  const name = await sql('ALTER TABLE pvp_ratings ADD COLUMN name TEXT');
  const region = await sql('ALTER TABLE pvp_ratings ADD COLUMN region TEXT');
  const info = await sql('PRAGMA table_info(pvp_ratings)');
  const cols = info.ok ? info.rows.map((row) => String(row[1])) : [];
  schemaDone = cols.includes('name') && cols.includes('region');
  return schemaDone || (name.ok && region.ok);
}

/** Nom yoki hududni saqlaydi (reyting qatorini yaratadi). */
async function saveProfile(pid, name, region) {
  if (!(await ready())) return false;
  const now = new Date().toISOString();
  const res = await sql(
    `INSERT INTO pvp_ratings (pid, elo, games, wins, losses, draws, updated_at, name, region)
     VALUES (?, ?, 0, 0, 0, 0, ?, ?, ?)
     ON CONFLICT(pid) DO UPDATE SET
       name = COALESCE(excluded.name, pvp_ratings.name),
       region = COALESCE(excluded.region, pvp_ratings.region),
       updated_at = excluded.updated_at`,
    [pid, START_ELO, now, name || null, region || null],
  );
  return res.ok;
}

const rowToPlayer = ([pid, name, region, elo, games, wins], index) => ({
  rank: index + 1,
  pid: String(pid),
  name: name || `O‘yinchi ${String(pid).replace(/^(tg:|dev:)/, '').slice(0, 8)}`,
  region: region ?? null,
  elo: Number(elo) || START_ELO,
  games: Number(games) || 0,
  wins: Number(wins) || 0,
});

async function topPlayers(region, limit) {
  if (!(await ready())) return [];
  const take = Math.max(1, Math.min(100, Number(limit) || 100));
  const args = [];
  let where = 'games > 0 AND elo > 0';
  if (region) {
    where += ' AND region = ?';
    args.push(region);
  }
  const res = await sql(
    `SELECT pid, name, region, elo, games, wins FROM pvp_ratings WHERE ${where} ORDER BY elo DESC LIMIT ${take}`,
    args,
  );
  return res.ok ? res.rows.map(rowToPlayer) : [];
}

async function ownRank(pid, region) {
  if (!(await ready()) || !pid) return null;
  const mine = await sql('SELECT elo, games, name, region FROM pvp_ratings WHERE pid = ?', [pid]);
  if (!mine.ok || !mine.rows[0]) return null;
  const [elo, games, name, myRegion] = mine.rows[0];
  const args = [Number(elo) || START_ELO];
  let where = 'games > 0 AND elo > ?';
  if (region) {
    where += ' AND region = ?';
    args.push(region);
  }
  const above = await sql(`SELECT COUNT(*) FROM pvp_ratings WHERE ${where}`, args);
  return {
    pid,
    name: name || 'Siz',
    elo: Number(elo) || START_ELO,
    games: Number(games) || 0,
    region: myRegion ?? null,
    rank: (above.ok && above.rows[0] ? Number(above.rows[0][0]) || 0 : 0) + 1,
  };
}

async function regionTable() {
  if (!(await ready())) return [];
  const res = await sql(
    `SELECT region, COUNT(*) AS players, AVG(elo) AS avg_elo, SUM(MAX(elo - ${START_ELO}, 0)) AS points
     FROM pvp_ratings
     WHERE games > 0 AND region IS NOT NULL AND region <> ''
     GROUP BY region
     ORDER BY points DESC, avg_elo DESC`,
  );
  if (!res.ok) return [];
  const rows = res.rows.map(([region, players, avgElo, points], index) => ({
    rank: index + 1,
    region: String(region),
    players: Number(players) || 0,
    avgElo: Math.round(Number(avgElo) || 0),
    points: Number(points) || 0,
  }));
  // Ro'yxatda bo'sh viloyatlar ham ko'rinsin (0 bilan).
  for (const name of REGIONS) {
    if (!rows.some((row) => row.region === name)) {
      rows.push({ rank: rows.length + 1, region: name, players: 0, avgElo: 0, points: 0 });
    }
  }
  return rows.map((row, index) => ({ ...row, rank: index + 1 }));
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method' });
  }
  const body = readJson(req, 4000);
  if (!body) return res.status(400).json({ ok: false, error: 'bad-json' });

  if (!rateLimit(`lead:${clientIp(req)}`, 600, 10 * 60 * 1000)) {
    return res.status(429).json({ ok: false, error: 'busy', message: 'Juda ko‘p so‘rov.' });
  }

  const me = identify(body);
  const action = String(body.action ?? 'top').trim();

  if (action === 'profile') {
    if (!me) return res.status(401).json({ ok: false, error: 'who' });
    const saved = await saveProfile(me.pid, cleanName(body.name) || me.name, normalizeRegion(body.region));
    return res.status(200).json({ ok: saved, storeReady: await ready() });
  }

  if (action === 'top') {
    const region = normalizeRegion(body.region);
    const limit = region ? 50 : 100;
    const players = await topPlayers(region, limit);
    const you = await ownRank(me?.pid, region);
    return res.status(200).json({ ok: true, region, players, you, regions: REGIONS });
  }

  if (action === 'regions') {
    return res.status(200).json({ ok: true, regions: await regionTable() });
  }

  return res.status(400).json({ ok: false, error: 'action' });
}

