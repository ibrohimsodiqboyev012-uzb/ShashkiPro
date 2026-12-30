/**
 * POST /api/leaderboard — reyting jadvallari.
 *
 *   action: "profile" { name, region }        -> nom va hududni saqlaydi
 *   action: "top"     { region?, limit? }     -> Top-100 (yoki hudud bo'yicha)
 *   action: "regions"                         -> viloyatlar jangi
 *
 * Har bir o'yinchining nomi va hududi `pvp_ratings` jadvalida turadi.
 *
 * Kim: faqat imzosi tekshirilgan Telegram `initData` (`tg:<telegram_id>`).
 * Bir Telegram akkaunt uchun jadvalda bitta qator bo'ladi — telefondan ham,
 * kompyuterdan ham o'sha `telegram_id` (`UNIQUE`) topiladi.
 */
import { medalsForPids } from './_medals.js';
import { normalizeRegion, REGIONS } from './_regions.js';
import { clientIp, ensureTelegramId, ensureTelegramIdUnique, mergeDuplicateTelegramIds, rateLimit, readJson, sql, storeReady } from './_store.js';
import { tgPlayer } from './_tg.js';

const START_ELO = 1000;

function cleanName(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

/** Faqat Telegram profili. Mehmon (qurilma) profili ochilmaydi. */
function identify(body) {
  return tgPlayer(body.initData);
}

let schemaDone = false;

/**
 * Jadvalni tayyorlaydi va eski dublikatlarni bir marta tozalaydi:
 *   - `telegram_id` ustuni qo'shiladi va `tg:<id>` qatorlaridan to'ldiriladi;
 *   - `telegram_id` ga UNIQUE indeks qo'yiladi (bitta akkaunt — bitta qator);
 *   - `tg:` bo'lmagan mehmon (qurilma) qatorlari o'chiriladi.
 */
async function ready() {
  if (!storeReady()) return false;
  if (schemaDone) return true;
  await sql('ALTER TABLE pvp_ratings ADD COLUMN name TEXT');
  await sql('ALTER TABLE pvp_ratings ADD COLUMN region TEXT');
  await ensureTelegramId();
  await sql(
    "UPDATE pvp_ratings SET telegram_id = CAST(substr(pid, 4) AS INTEGER) WHERE pid LIKE 'tg:%' AND telegram_id IS NULL",
  );
  // Mehmon (qurilma) qatorlari reytingda ko'rinmaydi — o'chiriladi.
  await sql("DELETE FROM pvp_ratings WHERE pid NOT LIKE 'tg:%' OR telegram_id IS NULL");
  // Mavjud dublikatlarni birlashtiramiz va UNIQUE indeks qo'yamiz.
  await mergeDuplicateTelegramIds();
  await ensureTelegramIdUnique();
  const info = await sql('PRAGMA table_info(pvp_ratings)');
  const cols = info.ok ? info.rows.map((row) => String(row[1])) : [];
  schemaDone = cols.includes('name') && cols.includes('region') && cols.includes('telegram_id');
  return schemaDone;
}

/** Nom yoki hududni saqlaydi (reyting qatorini yaratadi). */
async function saveProfile(me, name, region) {
  if (!(await ready())) return false;
  const now = new Date().toISOString();
  const res = await sql(
    `INSERT INTO pvp_ratings (pid, telegram_id, elo, games, wins, losses, draws, updated_at, name, region)
     VALUES (?, ?, ?, 0, 0, 0, 0, ?, ?, ?)
     ON CONFLICT(telegram_id) DO UPDATE SET
       pid = excluded.pid,
       telegram_id = excluded.telegram_id,
       name = COALESCE(excluded.name, pvp_ratings.name),
       region = COALESCE(excluded.region, pvp_ratings.region),
       updated_at = excluded.updated_at`,
    [me.pid, me.telegramId, START_ELO, now, name || null, region || null],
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
  let where = 'games > 0 AND elo > 0 AND telegram_id IS NOT NULL';
  if (region) {
    where += ' AND region = ?';
    args.push(region);
  }
  const res = await sql(
    `SELECT pid, name, region, elo, games, wins FROM pvp_ratings WHERE ${where} GROUP BY telegram_id ORDER BY elo DESC LIMIT ${take}`,
    args,
  );
  const rows = res.ok ? res.rows.map(rowToPlayer) : [];
  // Niki yonida eng yuqori medal (🥇/🥈/🥉) ko'rinadi.
  const medals = await medalsForPids(rows.map((row) => row.pid));
  return rows.map((row) => ({ ...row, medal: medals.get(row.pid)?.medal ?? null }));
}

async function ownRank(pid, region) {
  if (!(await ready()) || !pid) return null;
  const tid = pid && String(pid).startsWith('tg:') ? Number(String(pid).slice(3)) || null : null;
  const mine = tid
    ? await sql('SELECT elo, games, name, region FROM pvp_ratings WHERE telegram_id = ?', [tid])
    : await sql('SELECT elo, games, name, region FROM pvp_ratings WHERE pid = ?', [pid]);
  if (!mine.ok || !mine.rows[0]) return null;
  const [elo, games, name, myRegion] = mine.rows[0];
  const medals = await medalsForPids([pid]);
  const args = [Number(elo) || START_ELO];
  let where = 'games > 0 AND elo > ? AND telegram_id IS NOT NULL';
  if (region) {
    where += ' AND region = ?';
    args.push(region);
  }
  const above = await sql(`SELECT COUNT(DISTINCT telegram_id) FROM pvp_ratings WHERE ${where}`, args);
  return {
    pid,
    name: name || 'Siz',
    elo: Number(elo) || START_ELO,
    games: Number(games) || 0,
    region: myRegion ?? null,
    medal: medals.get(String(pid))?.medal ?? null,
    rank: (above.ok && above.rows[0] ? Number(above.rows[0][0]) || 0 : 0) + 1,
  };
}

async function regionTable() {
  if (!(await ready())) return [];
  const res = await sql(
    `SELECT region, COUNT(DISTINCT telegram_id) AS players, AVG(elo) AS avg_elo, SUM(MAX(elo - ${START_ELO}, 0)) AS points
     FROM pvp_ratings
     WHERE games > 0 AND region IS NOT NULL AND region <> '' AND telegram_id IS NOT NULL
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
    const saved = await saveProfile(me, cleanName(body.name) || me.name, normalizeRegion(body.region));
    return res.status(200).json({ ok: saved, storeReady: await ready() });
  }

  if (action === 'top') {
    // Har bir haqiqiy Telegram foydalanuvchisi uchun 1000 ELO / 0 partiya
    // profil birinchi kirishda yaratiladi (qurilma profili yo'q).
    if (me) {
      const mine = await sql('SELECT 1 FROM pvp_ratings WHERE telegram_id = ?', [me.telegramId]);
      if (mine.ok && !mine.rows.length) await saveProfile(me, me.name, null);
    }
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

