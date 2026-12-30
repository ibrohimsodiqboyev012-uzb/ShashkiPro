/**
 * Haftalik "ShashkiPro Arena" turnirlari.
 *
 * Arena qoidalari:
 *   • g'alaba +3 ochko, durang +1, mag'lubiyat 0;
 *   • ketma-ket 2 g'alabadan keyingi g'alaba +4 (🔥 Olovli seriya).
 *   • turnir tugagach 1/2/3-o'rin: +50/+30/+20 ELO va "👑 Hafta Chempioni" nishoni.
 *
 * Har yakshanba 21:00 (Toshkent, UTC+5) da 1 soatlik "Hafta Chempioni Kubogi"
 * avtomatik yaratiladi. `maintain()` har bir turnir so'rovida va cron'da
 * ishlaydi: yangi haftalik turnirni yaratadi va tugaganlarini yopadi.
 */
import { activeGroups, esc, recentUsers, TASHKENT_OFFSET_MS } from './_botdata.js';
import { ensureSchema, ensureTelegramId, sql, storeReady } from './_store.js';
import { tgCall } from './_tg.js';

const DAY = 86_400_000;
const WEEKLY_NAME = 'Hafta Chempioni Kubogi';
const BADGE = '👑 Hafta Chempioni';
const START_ELO = 1000;

const mem = {
  tournaments: new Map(),
  players: new Map(),
  badges: new Map(),
  rooms: new Map(),
};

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
       announced INTEGER NOT NULL DEFAULT 0
     )`,
  );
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

const fromTournament = ([id, name, startsAt, durationMin, prizeElo, prizeTitle, finishedAt, announced]) => ({
  id: String(id),
  name: name ?? '',
  startsAt: String(startsAt),
  durationMin: Number(durationMin) || 60,
  prizeElo: Number(prizeElo) || 50,
  prizeTitle: prizeTitle ?? null,
  endsAt: new Date(Date.parse(startsAt) + (Number(durationMin) || 60) * 60_000).toISOString(),
  finishedAt: finishedAt ?? null,
  announced: Number(announced ?? 0) || 0,
});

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

/* --- Vaqt ---------------------------------------------------------------- */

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

const weeklyId = (ms) => `weekly-${new Date(ms + TASHKENT_OFFSET_MS).toISOString().slice(0, 10)}`;

/* --- Saqlash ------------------------------------------------------------- */

export async function listTournaments(limit = 20) {
  const take = Math.max(1, Math.min(100, Number(limit) || 20));
  if (await db()) {
    const res = await sql(
      `SELECT id, name, starts_at, duration_min, prize_elo, prize_title, finished_at, announced
       FROM tournaments ORDER BY starts_at DESC LIMIT ${take}`,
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
  const duration = Math.max(5, Math.min(24 * 60, Math.round(Number(durationMin) || 60)));
  const prize = Math.max(0, Math.min(1000, Math.round(Number(prizeElo) || 50)));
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
  };
  if (await db()) {
    const res = await sql(
      `INSERT INTO tournaments (id, name, starts_at, duration_min, prize_elo, prize_title, created_by, created_at, announced)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`,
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

export async function tournamentById(id) {
  const key = String(id ?? '');
  if (!key) return null;
  if (await db()) {
    const res = await sql(
      `SELECT id, name, starts_at, duration_min, prize_elo, prize_title, finished_at, announced
       FROM tournaments WHERE id = ?`,
      [key],
    );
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
  if (await db()) {
    const res = await sql(
      `SELECT pid, name, region, points, games, wins, draws, losses, streak, last_game_at
       FROM tournament_players WHERE tournament_id = ?
       ORDER BY points DESC, games ASC, last_game_at ASC LIMIT ${take}`,
      [tournamentId],
    );
    return res.ok ? res.rows.map(playerRow) : [];
  }
  return [...mem.players.values()]
    .filter((row) => row.tournamentId === tournamentId)
    .sort((a, b) => b.points - a.points || a.games - b.games)
    .slice(0, take)
    .map((row) => ({ ...row }));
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

/* --- Mukofot va e'lon ---------------------------------------------------- */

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

async function addBadge(pid, place) {
  const now = new Date().toISOString();
  if (await db()) {
    await sql('INSERT OR REPLACE INTO player_badges (pid, badge, place, awarded_at) VALUES (?, ?, ?, ?)', [
      pid,
      BADGE,
      place,
      now,
    ]);
    return;
  }
  mem.badges.set(`${pid}:${BADGE}`, { pid, badge: BADGE, place, awardedAt: now });
}

/** Foydalanuvchi nishonlari. */
export async function userBadges(pid) {
  if (await db()) {
    const res = await sql('SELECT badge, place, awarded_at FROM player_badges WHERE pid = ?', [pid]);
    return res.ok
      ? res.rows.map(([badge, place, at]) => ({ badge: badge ?? BADGE, place: Number(place) || null, awardedAt: at ?? null }))
      : [];
  }
  return [...mem.badges.values()].filter((row) => row.pid === pid);
}

/** Natijani guruhlar va foydalanuvchilarga yuboradi. */
async function announceResults(tournament, top) {
  if (!top.length) return 0;
  const champion = top[0];
  const lines = [
    '🏆 <b>Haftalik Turnir yakunlandi!</b>',
    `Chempion: <b>${esc(champion.name)}</b>${champion.region ? ` (${esc(champion.region)})` : ''}!`,
  ];
  const medals = ['🥇', '🥈', '🥉'];
  for (let i = 1; i < top.length; i += 1) {
    lines.push(`${medals[i] ?? `${i + 1}.`} ${esc(top[i].name)} — ${top[i].points} ochko`);
  }
  lines.push('', `Turnir: ${esc(tournament.name)} · /turnir`);
  const text = lines.join('\n');

  const chats = [...(await activeGroups()).map((group) => group.chatId)];
  const users = await recentUsers(300);
  let sent = 0;
  for (let i = 0; i < chats.length + users.length; i += 10) {
    const batch = [...chats, ...users.map((user) => user.userId)].slice(i, i + 10);
    const results = await Promise.all(
      batch.map((chatId) =>
        tgCall('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true }),
      ),
    );
    sent += results.filter((result) => result.ok).length;
  }
  return sent;
}

/** Tugagan turnirlarni yopadi: mukofot, nishon va e'lon. */
export async function closeDue(now = Date.now()) {
  const all = await listTournaments(50);
  let closed = 0;
  for (const tournament of all) {
    if (tournament.finishedAt) continue;
    const end = Date.parse(tournament.startsAt) + tournament.durationMin * 60_000;
    if (now < end) continue;

    const top = await standingsOf(tournament.id, 3);
    const base = tournament.prizeElo || 50;
    const prizes = [base, Math.round(base * 0.6), Math.round(base * 0.4)];
    for (let i = 0; i < top.length; i += 1) {
      await addEloRaw(top[i].pid, prizes[i] ?? 0);
      await addBadge(top[i].pid, i + 1);
    }

    const finishedAt = new Date(now).toISOString();
    if (await db()) {
      await sql('UPDATE tournaments SET finished_at = ?, announced = 1 WHERE id = ?', [finishedAt, tournament.id]);
    } else {
      const row = mem.tournaments.get(tournament.id);
      if (row) mem.tournaments.set(tournament.id, { ...row, finishedAt, announced: 1 });
    }
    if (top.length) {
      try {
        await announceResults(tournament, top);
      } catch {
        /* e'lon yuborilmasa ham natija saqlanadi */
      }
    }
    closed += 1;
  }
  return closed;
}

/** Har so'rovda: haftalik turnirlar bormi va tugaganlari yopilganmi. */
export async function maintain() {
  await ensureWeekly();
  await closeDue();
}

/** Joriy faol yoki eng yaqin turnir. */
export async function currentTournament(now = Date.now()) {
  const all = await listTournaments(50);
  const active = all.filter((t) => statusOf(t, now) === 'active').sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  if (active.length) return active[0];
  const upcoming = all
    .filter((t) => statusOf(t, now) === 'upcoming')
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  if (upcoming.length) return upcoming[0];
  return all.find((t) => t.id.startsWith('weekly-')) ?? null;
}

/** `/turnir` va Mini App uchun to'liq ma'lumot. */
export async function tournamentView(tournament, pid) {
  if (!tournament) return null;
  const status = statusOf(tournament);
  const start = Date.parse(tournament.startsAt);
  const end = start + tournament.durationMin * 60_000;
  return {
    id: tournament.id,
    name: tournament.name,
    startsAt: tournament.startsAt,
    endsAt: new Date(end).toISOString(),
    durationMin: tournament.durationMin,
    status,
    prizeElo: tournament.prizeElo,
    prizeTitle: tournament.prizeTitle,
    leftMs: status === 'active' ? Math.max(0, end - Date.now()) : status === 'upcoming' ? Math.max(0, start - Date.now()) : 0,
    serverNow: Date.now(),
    standings: await standingsOf(tournament.id, 50),
    me: pid ? await playerStanding(tournament.id, pid) : null,
    joined: pid ? await isArenaJoined(tournament.id, pid) : false,
  };
}
