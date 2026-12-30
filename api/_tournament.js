/**
 * ShashkiPro Arena turnirlari — uch xil (barcha vaqtlar Toshkent, UTC+5):
 *
 *   • Haftalik — "Hafta Chempioni Kubogi": har yakshanba 21:00, 1 soat.
 *     1/2/3-o'rin: +50/+30/+20 ELO va "👑 Hafta Chempioni" nishoni.
 *   • Kunlik — "Kunlik Arena": har kuni 10:00–22:00 (12 soat).
 *     1/2/3-o'rin: +100/+50/+25 valyuta.
 *   • Oylik — "Yanvar Turniri" ... "Dekabr Turniri": oyning oxirgi 3 kunida
 *     (10:00 dan oxirgi kun 23:00 gacha).
 *     1/2/3-o'rin: +1000/+500/+250 valyuta va medallar
 *     "Dekabr 2026 🥇 / 🥈 / 🥉".
 *
 * Arena qoidalari (barchasida bir xil):
 *   • g'alaba +3 ochko, durang +1, mag'lubiyat 0;
 *   • ketma-ket 2 g'alabadan keyingi g'alaba +4 (🔥 Olovli seriya).
 *
 * `maintain()` har bir turnir so'rovida va cron'da ishlaydi: yangi turnirlarni
 * yaratadi, boshlanish e'lonini guruhlarga yuboradi va tugaganlarini yopadi
 * (mukofot, medal, guruhlarga hisobot va g'oliblarga shaxsiy tabrik).
 */
import { activeGroups, botStartApp, esc, recentUsers, TASHKENT_OFFSET_MS } from './_botdata.js';
import { medalsForPids } from './_medals.js';
import { creditCoins } from './_referral.js';
import { ensureSchema, ensureTelegramId, sql, storeReady } from './_store.js';
import { tgCall } from './_tg.js';

const DAY = 86_400_000;
/** Tugagan turnir natijalari bazada va ilovada 3 kun (72 soat) saqlanadi. */
export const RESULT_TTL_MS = 72 * 60 * 60 * 1000;
const WEEKLY_NAME = 'Hafta Chempioni Kubogi';
const BADGE = '👑 Hafta Chempioni';
const START_ELO = 1000;

export const DAILY_NAME = 'Kunlik Arena';
export const DAILY_PRIZES = [100, 50, 25];
export const MONTHLY_PRIZES = [1000, 500, 250];
export const UZ_MONTHS = [
  'Yanvar',
  'Fevral',
  'Mart',
  'Aprel',
  'May',
  'Iyun',
  'Iyul',
  'Avgust',
  'Sentyabr',
  'Oktabr',
  'Noyabr',
  'Dekabr',
];

const MEDALS = ['🥇', '🥈', '🥉'];
const MEDAL_NAMES = ['Oltin medal', 'Kumush medal', 'Bronza medal'];

const mem = {
  tournaments: new Map(),
  players: new Map(),
  badges: new Map(),
  rooms: new Map(),
};

/** Shu jarayonda boshlanish e'loni yuborilgan turnirlar (dublikat himoyasi). */
const startedClaim = new Set();
/** Shu jarayonda eslatma yuborilgan turnirlar. */
const startedRemind = new Set();

let schemaDone = false;

async function db() {
  if (!storeReady()) return false;
  if (schemaDone) return true;
  await ensureSchema();
  await ensureTelegramId();
  const tournaments = await sql(
    `CREATE TABLE IF NOT EXISTS tournaments (
       id TEXT PRIMARY KEY,
       name TEXT NOT NULL,
       starts_at TEXT NOT NULL,
       duration_min INTEGER NOT NULL,
       prize_elo INTEGER NOT NULL DEFAULT 0,
       prize_title TEXT,
       created_by TEXT,
       created_at TEXT NOT NULL,
       finished_at TEXT,
       announced INTEGER NOT NULL DEFAULT 0,
       start_announced INTEGER NOT NULL DEFAULT 0,
       reminded INTEGER NOT NULL DEFAULT 0
     )`,
  );
  // Eski jadvalga yangi ustunlar (mavjud bo'lsa xato e'tiborsiz qoladi).
  await sql('ALTER TABLE tournaments ADD COLUMN start_announced INTEGER NOT NULL DEFAULT 0');
  await sql('ALTER TABLE tournaments ADD COLUMN reminded INTEGER NOT NULL DEFAULT 0');
  const players = await sql(
    `CREATE TABLE IF NOT EXISTS tournament_players (
       tournament_id TEXT NOT NULL,
       pid TEXT NOT NULL,
       name TEXT,
       region TEXT,
       points INTEGER NOT NULL DEFAULT 0,
       games INTEGER NOT NULL DEFAULT 0,
       wins INTEGER NOT NULL DEFAULT 0,
       draws INTEGER NOT NULL DEFAULT 0,
       losses INTEGER NOT NULL DEFAULT 0,
       streak INTEGER NOT NULL DEFAULT 0,
       joined_at TEXT,
       last_game_at TEXT,
       PRIMARY KEY (tournament_id, pid)
     )`,
  );
  const badges = await sql(
    `CREATE TABLE IF NOT EXISTS player_badges (
       pid TEXT NOT NULL,
       badge TEXT NOT NULL,
       place INTEGER,
       awarded_at TEXT,
       PRIMARY KEY (pid, badge)
     )`,
  );
  const rooms = await sql(
    `CREATE TABLE IF NOT EXISTS tournament_rooms (
       room_id TEXT PRIMARY KEY,
       tournament_id TEXT NOT NULL,
       created_at TEXT
     )`,
  );
  schemaDone = tournaments.ok && players.ok && badges.ok && rooms.ok;
  return schemaDone;
}

const fromTournament = ([
  id,
  name,
  startsAt,
  durationMin,
  prizeElo,
  prizeTitle,
  finishedAt,
  announced,
  startAnnounced,
  reminded,
]) => ({
  id: String(id),
  name: name ?? '',
  startsAt: String(startsAt),
  durationMin: Number(durationMin) || 60,
  prizeElo: Number(prizeElo) || 0,
  prizeTitle: prizeTitle ?? null,
  endsAt: new Date(Date.parse(startsAt) + (Number(durationMin) || 60) * 60_000).toISOString(),
  finishedAt: finishedAt ?? null,
  announced: Number(announced ?? 0) || 0,
  startAnnounced: Number(startAnnounced ?? 0) || 0,
  reminded: Number(reminded ?? 0) || 0,
});

const TOURNAMENT_COLS =
  'id, name, starts_at, duration_min, prize_elo, prize_title, finished_at, announced, start_announced, reminded';

/** Turnir turi: `daily` | `monthly` | `weekly`. */
export function kindOf(id) {
  const key = String(id ?? '');
  if (key.startsWith('daily-')) return 'daily';
  if (key.startsWith('monthly-')) return 'monthly';
  return 'weekly';
}

/** 1/2/3-o'rin valyuta sovrinlari (haftalikda valyuta yo'q — ELO beriladi). */
export function prizesCoinsOf(kind) {
  if (kind === 'daily') return DAILY_PRIZES;
  if (kind === 'monthly') return MONTHLY_PRIZES;
  return [];
}

/** Turnir holati vaqt bo'yicha: `upcoming` | `active` | `finished`. */
export function statusOf(tournament, now = Date.now()) {
  if (!tournament) return 'none';
  if (tournament.finishedAt) return 'finished';
  const start = Date.parse(tournament.startsAt);
  const end = start + tournament.durationMin * 60_000;
  if (now < start) return 'upcoming';
  if (now < end) return 'active';
  return 'finished';
}

/* --- Vaqt (Toshkent, UTC+5) ---------------------------------------------- */

/** Toshkent vaqti bo'yicha yil, oy (0..11), kun, soat, daqiqa. */
function tashkentParts(now = Date.now()) {
  const d = new Date(now + TASHKENT_OFFSET_MS);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth(),
    d: d.getUTCDate(),
    hh: d.getUTCHours(),
    mm: d.getUTCMinutes(),
  };
}

/** Toshkent vaqti bilan berilgan sananing UTC millisekundlari. */
function tashkentMs(y, m, d, hh = 0, mm = 0) {
  return Date.UTC(y, m, d, hh, mm, 0) - TASHKENT_OFFSET_MS;
}

/** Toshkent sanasi `YYYY-MM-DD`. */
const tashkentDay = (ms) => new Date(ms + TASHKENT_OFFSET_MS).toISOString().slice(0, 10);

/** Toshkentda yakshanba 21:00 (UTC yakshanba 16:00) — keyingisi. */
function nextSunday2100(now = Date.now()) {
  const local = new Date(now + TASHKENT_OFFSET_MS);
  const add = (7 - local.getUTCDay()) % 7;
  let candidate =
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + add, 21, 0, 0) -
    TASHKENT_OFFSET_MS;
  if (candidate <= now) candidate += 7 * DAY;
  return candidate;
}

const weeklyId = (ms) => `weekly-${tashkentDay(ms)}`;
const dailyId = (ms) => `daily-${tashkentDay(ms)}`;

/** "Dekabr 2026" — turnir oyining o'zbekcha nomi (medal matni uchun). */
function monthLabelOf(tournament) {
  const p = tashkentParts(Date.parse(tournament.startsAt));
  return `${UZ_MONTHS[p.m]} ${p.y}`;
}

/** Toshkent vaqti `HH:MM` yoki `DD.MM HH:MM`. */
function clockText(ms, withDate = false) {
  const d = new Date(ms + TASHKENT_OFFSET_MS);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  if (!withDate) return `${hh}:${mm}`;
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}.${mo} ${hh}:${mm}`;
}

/* --- Saqlash ------------------------------------------------------------- */

export async function listTournaments(limit = 20) {
  const take = Math.max(1, Math.min(100, Number(limit) || 20));
  if (await db()) {
    const res = await sql(
      `SELECT ${TOURNAMENT_COLS} FROM tournaments ORDER BY starts_at DESC LIMIT ${take}`,
    );
    return res.ok ? res.rows.map(fromTournament) : [];
  }
  return [...mem.tournaments.values()]
    .sort((a, b) => b.startsAt.localeCompare(a.startsAt))
    .slice(0, take);
}

export async function createTournament({ id: customId, name, startsAt, durationMin, prizeElo, prizeTitle, createdBy }) {
  const cleanName = String(name ?? '').trim().slice(0, 80) || 'ShashkiPro Arena';
  const when = Date.parse(String(startsAt ?? ''));
  if (!Number.isFinite(when)) return { ok: false, error: 'time', message: 'Boshlanish vaqti noto‘g‘ri.' };
  // Oylik turnir oxirgi 3 kun davom etadi — 45 kungacha ruxsat.
  const duration = Math.max(5, Math.min(45 * 24 * 60, Math.round(Number(durationMin) || 60)));
  const prize = Math.max(0, Math.min(1000, Math.round(Number(prizeElo) || 0)));
  const id = String(customId ?? '').slice(0, 60) || `t-${when.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const row = {
    id,
    name: cleanName,
    startsAt: new Date(when).toISOString(),
    durationMin: duration,
    prizeElo: prize,
    prizeTitle: String(prizeTitle ?? '').trim().slice(0, 40) || null,
    createdBy: createdBy ?? null,
    createdAt: new Date().toISOString(),
    finishedAt: null,
    announced: 0,
    startAnnounced: 0,
    reminded: 0,
  };
  if (await db()) {
    const res = await sql(
      `INSERT INTO tournaments (id, name, starts_at, duration_min, prize_elo, prize_title, created_by, created_at, announced, start_announced)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0)`,
      [row.id, row.name, row.startsAt, row.durationMin, row.prizeElo, row.prizeTitle, row.createdBy, row.createdAt],
    );
    if (!res.ok) return { ok: false, error: 'store', message: 'Turnir saqlanmadi.' };
    return { ok: true, tournament: row };
  }
  mem.tournaments.set(id, row);
  return { ok: true, tournament: row };
}

/** Bitta haftalik turnir qatorini yaratadi (id barqaror: `weekly-<sana>`). */
async function ensureWeeklyRow(start) {
  const id = weeklyId(start);
  if (await tournamentById(id)) return;
  await createTournament({
    id,
    name: WEEKLY_NAME,
    startsAt: new Date(start).toISOString(),
    durationMin: 60,
    prizeElo: 50,
    prizeTitle: 'Hafta Chempioni',
    createdBy: 'system',
  });
}

/** Haftalik turnirlar jadvalda borligini ta'minlaydi. */
async function ensureWeekly(now = Date.now()) {
  const next = nextSunday2100(now);
  const current = next - 7 * DAY;
  // Hozir o'ynalayotgan haftalik (yakshanba 21:00–22:00).
  if (now >= current && now < current + 60 * 60_000) await ensureWeeklyRow(current);
  await ensureWeeklyRow(next);
}

/** Bugungi Kunlik Arena (10:00–22:00 Toshkent). */
async function ensureDaily(now = Date.now()) {
  const p = tashkentParts(now);
  const start = tashkentMs(p.y, p.m, p.d, 10, 0);
  const id = dailyId(start);
  if (await tournamentById(id)) return;
  await createTournament({
    id,
    name: DAILY_NAME,
    startsAt: new Date(start).toISOString(),
    durationMin: 12 * 60,
    prizeElo: 0,
    prizeTitle: 'Kunlik Arena',
    createdBy: 'system',
  });
}

/** Joriy oyning Oylik Turniri: oxirgi 3 kun (10:00 dan oxirgi kun 23:00 gacha). */
async function ensureMonthly(now = Date.now()) {
  const p = tashkentParts(now);
  const lastDay = new Date(Date.UTC(p.y, p.m + 1, 0)).getUTCDate();
  const startDay = Math.max(1, lastDay - 2);
  const start = tashkentMs(p.y, p.m, startDay, 10, 0);
  if (now < start) return;
  const id = `monthly-${p.y}-${String(p.m + 1).padStart(2, '0')}`;
  if (await tournamentById(id)) return;
  const end = tashkentMs(p.y, p.m, lastDay, 23, 0);
  await createTournament({
    id,
    name: `${UZ_MONTHS[p.m]} Turniri`,
    startsAt: new Date(start).toISOString(),
    durationMin: Math.round((end - start) / 60_000),
    prizeElo: 0,
    prizeTitle: 'Oylik Turnir',
    createdBy: 'system',
  });
}

export async function tournamentById(id) {
  const key = String(id ?? '');
  if (!key) return null;
  if (await db()) {
    const res = await sql(`SELECT ${TOURNAMENT_COLS} FROM tournaments WHERE id = ?`, [key]);
    return res.ok && res.rows[0] ? fromTournament(res.rows[0]) : null;
  }
  return mem.tournaments.get(key) ?? null;
}

/* --- O'yinchilar --------------------------------------------------------- */

export async function joinTournament(tournamentId, pid, name, region) {
  const t = await tournamentById(tournamentId);
  if (!t) return { ok: false, error: 'not-found', message: 'Turnir topilmadi.' };
  const status = statusOf(t);
  if (status !== 'active' && status !== 'upcoming') {
    return { ok: false, error: 'closed', message: 'Turnir allaqachon tugagan.' };
  }
  const now = new Date().toISOString();
  const cleanName = String(name ?? '').trim().slice(0, 40) || 'O‘yinchi';
  if (await db()) {
    const res = await sql(
      `INSERT INTO tournament_players (tournament_id, pid, name, region, joined_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(tournament_id, pid) DO UPDATE SET name = excluded.name, region = excluded.region`,
      [t.id, pid, cleanName, region ?? null, now],
    );
    return res.ok ? { ok: true, status } : { ok: false, error: 'store', message: 'Turnirga yozilmadi.' };
  }
  const key = `${t.id}:${pid}`;
  const prev = mem.players.get(key);
  mem.players.set(key, {
    tournamentId: t.id,
    pid,
    name: cleanName,
    region: region ?? null,
    points: prev?.points ?? 0,
    games: prev?.games ?? 0,
    wins: prev?.wins ?? 0,
    draws: prev?.draws ?? 0,
    losses: prev?.losses ?? 0,
    streak: prev?.streak ?? 0,
    joinedAt: prev?.joinedAt ?? now,
    lastGameAt: prev?.lastGameAt ?? null,
  });
  return { ok: true, status };
}

export async function isArenaJoined(tournamentId, pid) {
  if (await db()) {
    const res = await sql('SELECT 1 FROM tournament_players WHERE tournament_id = ? AND pid = ?', [tournamentId, pid]);
    return Boolean(res.ok && res.rows.length);
  }
  return mem.players.has(`${tournamentId}:${pid}`);
}

/** Turnirga hozir qo'shilib/o'ynash mumkinmi. */
export async function arenaOpen(tournamentId) {
  const t = await tournamentById(tournamentId);
  if (!t) return { ok: false, error: 'not-found', message: 'Turnir topilmadi.' };
  const status = statusOf(t);
  if (status === 'active') return { ok: true, tournament: t };
  if (status === 'upcoming') {
    const left = Math.max(0, Date.parse(t.startsAt) - Date.now());
    const min = Math.ceil(left / 60_000);
    return { ok: false, error: 'not-started', message: `Turnir ${min} daqiqadan keyin boshlanadi.` };
  }
  return { ok: false, error: 'closed', message: 'Turnir tugagan.' };
}

function playerRow([pid, name, region, points, games, wins, draws, losses, streak, lastGameAt]) {
  return {
    pid: String(pid),
    name: name ?? 'O‘yinchi',
    region: region ?? null,
    points: Number(points) || 0,
    games: Number(games) || 0,
    wins: Number(wins) || 0,
    draws: Number(draws) || 0,
    losses: Number(losses) || 0,
    streak: Number(streak) || 0,
    lastGameAt: lastGameAt ?? null,
  };
}

/** Jonli jadval: ochko bo'yicha, teng bo'lsa kamroq partiya yuqorida. */
export async function standingsOf(tournamentId, limit = 50) {
  const take = Math.max(1, Math.min(200, Number(limit) || 50));
  let rows = [];
  if (await db()) {
    const res = await sql(
      `SELECT pid, name, region, points, games, wins, draws, losses, streak, last_game_at
       FROM tournament_players WHERE tournament_id = ?
       ORDER BY points DESC, games ASC, last_game_at ASC LIMIT ${take}`,
      [tournamentId],
    );
    rows = res.ok ? res.rows.map(playerRow) : [];
  } else {
    rows = [...mem.players.values()]
      .filter((row) => row.tournamentId === tournamentId)
      .sort((a, b) => b.points - a.points || a.games - b.games)
      .slice(0, take)
      .map((row) => ({ ...row }));
  }
  // Niki yonida eng yuqori medal ko'rinadi.
  const medals = await medalsForPids(rows.map((row) => row.pid));
  return rows.map((row) => ({
    ...row,
    medal: medals.get(row.pid)?.medal ?? null,
  }));
}

export async function playerStanding(tournamentId, pid) {
  const all = await standingsOf(tournamentId, 200);
  const index = all.findIndex((row) => row.pid === pid);
  return index < 0 ? null : { ...all[index], rank: index + 1 };
}

/* --- Arena xonalari ------------------------------------------------------ */

export async function createArenaRoom(roomId, tournamentId) {
  if (await db()) {
    await sql('INSERT OR REPLACE INTO tournament_rooms (room_id, tournament_id, created_at) VALUES (?, ?, ?)', [
      roomId,
      tournamentId,
      new Date().toISOString(),
    ]);
    return;
  }
  mem.rooms.set(String(roomId), { roomId: String(roomId), tournamentId });
}

/** Turnirda kutayotgan raqib xonasi (bo'sh bo'lmasa `null`). */
export async function findArenaRoom(tournamentId, pid) {
  if (await db()) {
    const res = await sql(
      `SELECT r.id FROM tournament_rooms tr
       JOIN pvp_rooms r ON r.id = tr.room_id
       WHERE tr.tournament_id = ? AND r.status = 'waiting' AND r.white <> ?
       ORDER BY r.created_at ASC LIMIT 5`,
      [tournamentId, pid],
    );
    if (!res.ok) return null;
    return res.rows.length ? String(res.rows[0][0]) : null;
  }
  for (const row of mem.rooms.values()) {
    if (row.tournamentId === tournamentId) return row.roomId;
  }
  return null;
}

/** Tugagan xona turnirga tegishlimi. */
export async function arenaRoomTournament(roomId) {
  if (await db()) {
    const res = await sql('SELECT tournament_id FROM tournament_rooms WHERE room_id = ?', [roomId]);
    return res.ok && res.rows[0] ? String(res.rows[0][0]) : null;
  }
  return mem.rooms.get(String(roomId))?.tournamentId ?? null;
}

/**
 * Arena o'yini natijasini ochkoga aylantiradi. Bir marta ishlaydi:
 * xona va turnir bog'lanishi o'chiriladi.
 */
export async function recordArenaResult(room) {
  if (!room || room.status !== 'finished' || !room.result) return false;
  const tournamentId = await arenaRoomTournament(room.id);
  if (!tournamentId) return false;

  const whiteWon = room.result === 'white';
  const blackWon = room.result === 'black';
  const draw = room.result === 'draw';

  await applyPoints(tournamentId, room.white, whiteWon ? 'win' : draw ? 'draw' : 'loss');
  await applyPoints(tournamentId, room.black, blackWon ? 'win' : draw ? 'draw' : 'loss');

  if (await db()) {
    await sql('DELETE FROM tournament_rooms WHERE room_id = ?', [room.id]);
  } else {
    mem.rooms.delete(String(room.id));
  }
  return true;
}

/** Bitta o'yinchi ochkosini yozadi (Arena qoidasi bilan). */
async function applyPoints(tournamentId, pid, outcome) {
  if (!pid) return;
  const now = new Date().toISOString();
  if (await db()) {
    const current = await sql(
      'SELECT points, games, wins, draws, losses, streak FROM tournament_players WHERE tournament_id = ? AND pid = ?',
      [tournamentId, pid],
    );
    const row = current.ok && current.rows[0] ? current.rows[0] : [0, 0, 0, 0, 0, 0];
    const points = Number(row[0]) || 0;
    const games = Number(row[1]) || 0;
    const wins = Number(row[2]) || 0;
    const draws = Number(row[3]) || 0;
    const losses = Number(row[4]) || 0;
    const streak = Number(row[5]) || 0;
    let add = 0;
    let nextStreak = streak;
    if (outcome === 'win') {
      add = streak >= 2 ? 4 : 3;
      nextStreak = streak + 1;
    } else if (outcome === 'draw') {
      add = 1;
      nextStreak = 0;
    } else {
      nextStreak = 0;
    }
    await sql(
      `INSERT INTO tournament_players (tournament_id, pid, points, games, wins, draws, losses, streak, joined_at, last_game_at)
       VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(tournament_id, pid) DO UPDATE SET
         points = excluded.points, games = excluded.games, wins = excluded.wins,
         draws = excluded.draws, losses = excluded.losses, streak = excluded.streak,
         last_game_at = excluded.last_game_at`,
      [
        tournamentId,
        pid,
        points + add,
        wins + (outcome === 'win' ? 1 : 0),
        draws + (outcome === 'draw' ? 1 : 0),
        losses + (outcome === 'loss' ? 1 : 0),
        nextStreak,
        now,
        now,
      ],
    );
    return;
  }
  const key = `${tournamentId}:${pid}`;
  const prev = mem.players.get(key);
  if (!prev) return; // turnirga yozilmagan o'yinchi ochko olmaydi
  const add = outcome === 'win' ? (prev.streak >= 2 ? 4 : 3) : outcome === 'draw' ? 1 : 0;
  mem.players.set(key, {
    ...prev,
    points: prev.points + add,
    games: prev.games + 1,
    wins: prev.wins + (outcome === 'win' ? 1 : 0),
    draws: prev.draws + (outcome === 'draw' ? 1 : 0),
    losses: prev.losses + (outcome === 'loss' ? 1 : 0),
    streak: outcome === 'win' ? prev.streak + 1 : 0,
    lastGameAt: now,
  });
}

/* --- Mukofot, nishon va e'lon -------------------------------------------- */

async function addEloRaw(pid, delta) {
  if (!pid) return;
  if (await db()) {
    await sql(
      `INSERT INTO pvp_ratings (pid, telegram_id, elo, games, wins, losses, draws, updated_at)
       VALUES (?, ?, ?, 0, 0, 0, 0, ?)
       ON CONFLICT(telegram_id) DO UPDATE SET
         pid = excluded.pid,
         telegram_id = excluded.telegram_id,
         elo = MAX(100, pvp_ratings.elo + ?),
         updated_at = ?`,
      [
        pid,
        String(pid).startsWith('tg:') ? Number(String(pid).slice(3)) || null : null,
        START_ELO + delta,
        new Date().toISOString(),
        delta,
        new Date().toISOString(),
      ],
    );
  }
}

async function addBadge(pid, badge, place) {
  if (!pid) return;
  const now = new Date().toISOString();
  if (await db()) {
    await sql('INSERT OR REPLACE INTO player_badges (pid, badge, place, awarded_at) VALUES (?, ?, ?, ?)', [
      pid,
      badge,
      place,
      now,
    ]);
    return;
  }
  mem.badges.set(`${pid}:${badge}`, { pid, badge, place, awardedAt: now });
}

/** Foydalanuvchi nishonlari (haftalik nishon + oylik medallar). */
export async function userBadges(pid) {
  if (await db()) {
    const res = await sql('SELECT badge, place, awarded_at FROM player_badges WHERE pid = ?', [pid]);
    return res.ok
      ? res.rows.map(([badge, place, at]) => ({ badge: badge ?? BADGE, place: Number(place) || null, awardedAt: at ?? null }))
      : [];
  }
  return [...mem.badges.values()].filter((row) => row.pid === pid);
}

/** Guruhdagi «⚔️ O‘yinga kirish» tugmasi uchun Mini App havolasi. */
async function playLink() {
  try {
    return await botStartApp('tournament');
  } catch {
    return '';
  }
}

/**
 * Barcha faol guruhlarga xabar yuboradi. Tugma guruhda ishlashi uchun
 * `url` (t.me Mini App havolasi) ishlatiladi.
 */
async function sendToGroups(text) {
  const chats = (await activeGroups()).map((group) => group.chatId);
  if (!chats.length) return 0;
  const url = await playLink();
  const replyMarkup = url ? { inline_keyboard: [[{ text: '⚔️ O‘yinga kirish', url }]] } : undefined;
  let sent = 0;
  for (let i = 0; i < chats.length; i += 10) {
    const batch = chats.slice(i, i + 10);
    const results = await Promise.all(
      batch.map((chatId) =>
        tgCall('sendMessage', {
          chat_id: chatId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        }),
      ),
    );
    sent += results.filter((result) => result.ok).length;
  }
  return sent;
}

/** Bot orqali barcha foydalanuvchilarga shaxsiy eslatma/ xabar yuboradi. */
async function sendPrivateUsers(text) {
  const users = await recentUsers(500);
  if (!users.length) return 0;
  const url = await playLink();
  const replyMarkup = url ? { inline_keyboard: [[{ text: '⚔️ O‘yinga kirish', url }]] } : undefined;
  let sent = 0;
  for (let i = 0; i < users.length; i += 10) {
    const batch = users.slice(i, i + 10);
    const results = await Promise.all(
      batch.map((user) =>
        tgCall('sendMessage', {
          chat_id: user.userId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        }),
      ),
    );
    sent += results.filter((result) => result.ok).length;
  }
  return sent;
}

/** Turnir tugashidan oldin bot orqali shaxsiy eslatma matni. */
function reminderText(tournament, now) {
  const kind = kindOf(tournament.id);
  const end = Date.parse(tournament.startsAt) + tournament.durationMin * 60_000;
  const left = Math.max(1, Math.round((end - now) / 60_000));
  if (kind === 'monthly') {
    return [
      `⏳ <b>${esc(tournament.name)} tugashiga ${left} daqiqa qoldi!</b>`,
      `🎁 Sovrinlar: 🥇 +${MONTHLY_PRIZES[0]} valyuta va medal · 🥈 +${MONTHLY_PRIZES[1]} · 🥉 +${MONTHLY_PRIZES[2]}`,
      '«⚔️ O‘yinga kirish» tugmasini bosing va o‘rningizni yaxshilang!',
    ].join('\n');
  }
  return [
    `⏳ <b>${DAILY_NAME} tugashiga ${left} daqiqa qoldi!</b>`,
    `🎁 Sovrinlar: 🥇 +${DAILY_PRIZES[0]} · 🥈 +${DAILY_PRIZES[1]} · 🥉 +${DAILY_PRIZES[2]} valyuta`,
    '«⚔️ O‘yinga kirish» tugmasini bosing va ochko yig‘ib ulguring!',
  ].join('\n');
}

/** Kunlik va oylik arena tugashiga 1 soat qolganda bot orqali eslatma. */
async function remindDue(now = Date.now()) {
  const all = await listTournaments(60);
  let sent = 0;
  for (const tournament of all) {
    if (tournament.finishedAt || tournament.reminded) continue;
    const kind = kindOf(tournament.id);
    if (kind === 'weekly') continue;
    const end = Date.parse(tournament.startsAt) + tournament.durationMin * 60_000;
    if (now < end - 90 * 60_000 || now >= end) continue;
    if (startedRemind.has(tournament.id)) continue;
    startedRemind.add(tournament.id);
    if (await db()) {
      await sql('UPDATE tournaments SET reminded = 1 WHERE id = ?', [tournament.id]);
    } else {
      const row = mem.tournaments.get(tournament.id);
      if (row) mem.tournaments.set(tournament.id, { ...row, reminded: 1 });
    }
    try {
      sent += await sendPrivateUsers(reminderText(tournament, now));
    } catch {
      /* eslatma yuborilmasa ham davom etadi */
    }
  }
  return sent;
}

/** G'olibga shaxsiy chatga tabrik xabari. */
async function sendCongrats(pid, text) {
  if (!String(pid ?? '').startsWith('tg:')) return false;
  const chatId = Number(String(pid).slice(3)) || null;
  if (!chatId) return false;
  const res = await tgCall('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  });
  return Boolean(res.ok);
}

/** Turnir boshlanganda guruhlarga yuboriladigan e'lon. */
function startText(tournament) {
  const kind = kindOf(tournament.id);
  const start = Date.parse(tournament.startsAt);
  const end = start + tournament.durationMin * 60_000;
  const rules = 'G‘alaba +3 · durang +1 · ketma-ket 2 g‘alabadan keyin +4 🔥';
  if (kind === 'daily') {
    return [
      `🏟 <b>${DAILY_NAME} boshlandi!</b>`,
      `⏰ Bugun ${clockText(start)} – ${clockText(end)} (Toshkent)`,
      rules,
      `🎁 Sovrinlar: 🥇 +${DAILY_PRIZES[0]} · 🥈 +${DAILY_PRIZES[1]} · 🥉 +${DAILY_PRIZES[2]} valyuta`,
      '',
      '«⚔️ O‘yinga kirish» tugmasini bosing va ochko yig‘ing!',
    ].join('\n');
  }
  if (kind === 'monthly') {
    const label = monthLabelOf(tournament);
    return [
      `🏟 <b>${esc(tournament.name)} boshlandi!</b>`,
      `⏰ ${clockText(start, true)} – ${clockText(end, true)} (Toshkent)`,
      rules,
      `🎁 Sovrinlar: 🥇 +${MONTHLY_PRIZES[0]} valyuta va 🥇 Oltin medal (${label})`,
      `🥈 +${MONTHLY_PRIZES[1]} valyuta va 🥈 Kumush medal · 🥉 +${MONTHLY_PRIZES[2]} valyuta va 🥉 Bronza medal`,
      '',
      '«⚔️ O‘yinga kirish» tugmasini bosing — oy chempioni bo‘ling!',
    ].join('\n');
  }
  return [
    `🏟 <b>${WEEKLY_NAME} boshlandi!</b>`,
    `⏰ ${clockText(start, true)} – ${clockText(end)} (Toshkent) · 1 soat`,
    rules,
    '🎁 Sovrinlar: 🥇 +50 ELO va 👑 Hafta Chempioni · 🥈 +30 ELO · 🥉 +20 ELO',
    '',
    '«⚔️ O‘yinga kirish» tugmasini bosing va o‘ynang!',
  ].join('\n');
}

/** Turnir tugaganda guruhlarga yuboriladigan yakuniy natija. */
function resultText(tournament, top, prizeLines) {
  const kind = kindOf(tournament.id);
  const title =
    kind === 'daily'
      ? '🏆 <b>Kunlik Arena yakunlandi!</b>'
      : kind === 'monthly'
        ? `🏆 <b>${esc(tournament.name)} yakunlandi!</b>`
        : '🏆 <b>Haftalik Arena yakunlandi!</b>';
  const lines = [title, ''];
  if (!top.length) {
    lines.push('Bu safar ishtirokchi bo‘lmadi.');
  } else {
    top.forEach((row, i) => {
      const medal = MEDALS[i] ?? `${i + 1}.`;
      const extras = [];
      if (prizeLines[i]) extras.push(`+${prizeLines[i]}`);
      if (kind === 'monthly') extras.push(`${MEDALS[i]} ${MEDAL_NAMES[i]}`);
      lines.push(`${medal} <b>${esc(row.name)}</b>${row.region ? ` (${esc(row.region)})` : ''} — ${row.points} ochko`);
      if (extras.length) lines.push(`   🎁 ${extras.join(' · ')}`);
    });
  }
  lines.push('', `Turnir: ${esc(tournament.name)} · /turnir`);
  return lines.join('\n');
}

/** Turnir tugadi: mukofotlarni beradi va e'lon qiladi. */
async function finishTournament(tournament, now) {
  const kind = kindOf(tournament.id);
  const top = await standingsOf(tournament.id, 3);
  const finishedAt = new Date(now).toISOString();

  // Avval "yopilgan" deb belgilaymiz (bir vaqtda ikki marta mukofot berilmasin).
  if (await db()) {
    await sql('UPDATE tournaments SET finished_at = ?, announced = 1 WHERE id = ? AND finished_at IS NULL', [
      finishedAt,
      tournament.id,
    ]);
  } else {
    const row = mem.tournaments.get(tournament.id);
    if (row && !row.finishedAt) mem.tournaments.set(tournament.id, { ...row, finishedAt, announced: 1 });
  }

  const prizeLines = [];
  for (let i = 0; i < top.length; i += 1) {
    const pid = top[i].pid;
    const place = i + 1;
    if (kind === 'weekly') {
      const base = tournament.prizeElo || 50;
      const prizes = [base, Math.round(base * 0.6), Math.round(base * 0.4)];
      const value = prizes[i] ?? 0;
      await addEloRaw(pid, value);
      await addBadge(pid, BADGE, place);
      prizeLines.push(`${value} ELO va «${BADGE}» nishoni`);
    } else if (kind === 'daily') {
      const coins = DAILY_PRIZES[i] ?? 0;
      await creditCoins(pid, coins);
      prizeLines.push(`${coins} valyuta`);
    } else {
      const coins = MONTHLY_PRIZES[i] ?? 0;
      const label = monthLabelOf(tournament);
      const medal = MEDALS[i] ?? '🥇';
      await creditCoins(pid, coins);
      await addBadge(pid, `${label} ${medal}`, place);
      prizeLines.push(`${coins} valyuta + ${medal} ${MEDAL_NAMES[i] ?? 'medal'} (${label})`);
    }
  }

  if (!top.length) return 0;

  let sent = 0;
  // Guruhlarga yakuniy natija yuborilmaydi (guruhlarga faqat boshlanish e'loni ketadi).

  // G'oliblarga shaxsiy tabrik.
  for (let i = 0; i < top.length; i += 1) {
    const row = top[i];
    const text = `🎉 Tabriklaymiz, <b>${esc(row.name)}</b>! Siz <b>${esc(tournament.name)}</b>da ${i + 1}-o‘rinni egalladingiz! Mukofot: ${prizeLines[i]} hisobingizga qo‘shildi!`;
    try {
      await sendCongrats(row.pid, text);
    } catch {
      /* shaxsiy xabar bloklangan bo'lsa davom etamiz */
    }
  }
  return sent;
}

/** Tugagan turnirlarni yopadi: mukofot, nishon/medal va e'lon. */
export async function closeDue(now = Date.now()) {
  const all = await listTournaments(60);
  let closed = 0;
  for (const tournament of all) {
    if (tournament.finishedAt) continue;
    const end = Date.parse(tournament.startsAt) + tournament.durationMin * 60_000;
    if (now < end) continue;
    await finishTournament(tournament, now);
    closed += 1;
  }
  return closed;
}

/** Boshlangan turnirlar uchun guruhlarga bir marta boshlanish e'lonini yuboradi. */
async function announceStarts(now = Date.now()) {
  const all = await listTournaments(60);
  let sent = 0;
  for (const tournament of all) {
    if (tournament.finishedAt || tournament.startAnnounced) continue;
    const start = Date.parse(tournament.startsAt);
    const end = start + tournament.durationMin * 60_000;
    if (now < start || now >= end) continue;
    if (startedClaim.has(tournament.id)) continue;
    startedClaim.add(tournament.id);
    if (await db()) {
      await sql('UPDATE tournaments SET start_announced = 1 WHERE id = ?', [tournament.id]);
    } else {
      const row = mem.tournaments.get(tournament.id);
      if (row) mem.tournaments.set(tournament.id, { ...row, startAnnounced: 1 });
    }
    try {
      // Guruhlarga faqat boshlanganda e'lon ketadi.
      sent += await sendToGroups(startText(tournament));
    } catch {
      /* e'lon yuborilmasa ham turnir davom etadi */
    }
    try {
      // Bot orqali foydalanuvchilarga shaxsiy xabar.
      await sendPrivateUsers(startText(tournament));
    } catch {
      /* shaxsiy xabar yuborilmasa ham davom etadi */
    }
  }
  return sent;
}

/**
 * Tugaganiga 72 soatdan oshgan turnirlar natijalarini bazadan o'chiradi.
 * Medallar (`player_badges`) va valyutalar (`tg_coins`) TEGILMAYDI — ular
 * o'yinchi profilida doimiy qoladi.
 */
export async function purgeOldResults(now = Date.now()) {
  const cutoff = new Date(now - RESULT_TTL_MS).toISOString();
  if (await db()) {
    const res = await sql('SELECT id FROM tournaments WHERE finished_at IS NOT NULL AND finished_at < ?', [cutoff]);
    const ids = res.ok ? res.rows.map((row) => String(row[0])) : [];
    if (!ids.length) return 0;
    const marks = ids.map(() => '?').join(', ');
    await sql(`DELETE FROM tournament_players WHERE tournament_id IN (${marks})`, ids);
    await sql(`DELETE FROM tournament_rooms WHERE tournament_id IN (${marks})`, ids);
    const del = await sql('DELETE FROM tournaments WHERE finished_at IS NOT NULL AND finished_at < ?', [cutoff]);
    return del.ok ? ids.length : 0;
  }
  let removed = 0;
  for (const [id, row] of [...mem.tournaments.entries()]) {
    if (!row.finishedAt || Date.parse(row.finishedAt) >= Date.parse(cutoff)) continue;
    mem.tournaments.delete(id);
    for (const key of [...mem.players.keys()]) {
      if (key.startsWith(`${id}:`)) mem.players.delete(key);
    }
    for (const [roomId, room] of [...mem.rooms.entries()]) {
      if (room.tournamentId === id) mem.rooms.delete(roomId);
    }
    removed += 1;
  }
  return removed;
}

/** WebApp «So‘nggi natijalar» bo‘limi: oxirgi 72 soatda tugagan turnirlar. */
export async function recentResults(limit = 10, now = Date.now()) {
  const take = Math.max(1, Math.min(20, Number(limit) || 10));
  const cutoff = now - RESULT_TTL_MS;
  const all = await listTournaments(100);
  const finished = all
    .filter((t) => {
      if (!t.finishedAt) return false;
      const at = Date.parse(t.finishedAt);
      return Number.isFinite(at) && at >= cutoff && at <= now;
    })
    .sort((a, b) => String(b.finishedAt).localeCompare(String(a.finishedAt)))
    .slice(0, take);
  return Promise.all(
    finished.map(async (t) => {
      const kind = kindOf(t.id);
      return {
        id: t.id,
        kind,
        name: t.name,
        startsAt: t.startsAt,
        finishedAt: t.finishedAt,
        prizeElo: t.prizeElo,
        prizeCoins: prizesCoinsOf(kind),
        standings: await standingsOf(t.id, 50),
      };
    }),
  );
}

/** Har so'rovda: turnirlar jadvalda bormi, e'lon va yakunlar bajarilganmi, eski natijalar tozalanganmi. */
export async function maintain() {
  await ensureWeekly();
  await ensureDaily();
  await ensureMonthly();
  await announceStarts();
  await remindDue();
  await closeDue();
  await purgeOldResults();
}

const kindPriority = (tournament) => {
  const kind = kindOf(tournament.id);
  if (kind === 'daily') return 0;
  if (kind === 'weekly') return 1;
  return 2;
};

/** Joriy faol yoki eng yaqin turnir. */
export async function currentTournament(now = Date.now()) {
  const all = await listTournaments(60);
  const active = all
    .filter((t) => statusOf(t, now) === 'active')
    .sort((a, b) => kindPriority(a) - kindPriority(b) || a.startsAt.localeCompare(b.startsAt));
  if (active.length) return active[0];
  const upcoming = all
    .filter((t) => statusOf(t, now) === 'upcoming')
    .sort((a, b) => kindPriority(a) - kindPriority(b) || a.startsAt.localeCompare(b.startsAt));
  if (upcoming.length) return upcoming[0];
  return all.find((t) => t.id.startsWith('weekly-')) ?? null;
}

/** `/turnir` va Mini App uchun to'liq ma'lumot. */
export async function tournamentView(tournament, pid) {
  if (!tournament) return null;
  const status = statusOf(tournament);
  const start = Date.parse(tournament.startsAt);
  const end = start + tournament.durationMin * 60_000;
  const kind = kindOf(tournament.id);
  return {
    id: tournament.id,
    kind,
    name: tournament.name,
    startsAt: tournament.startsAt,
    endsAt: new Date(end).toISOString(),
    durationMin: tournament.durationMin,
    status,
    prizeElo: tournament.prizeElo,
    prizeCoins: prizesCoinsOf(kind),
    prizeTitle: tournament.prizeTitle,
    leftMs: status === 'active' ? Math.max(0, end - Date.now()) : status === 'upcoming' ? Math.max(0, start - Date.now()) : 0,
    serverNow: Date.now(),
    standings: await standingsOf(tournament.id, 50),
    me: pid ? await playerStanding(tournament.id, pid) : null,
    joined: pid ? await isArenaJoined(tournament.id, pid) : false,
  };
}
