/**
 * PVP: ikki kishi uchun xona (kod bilan) va o'yin soati.
 *
 * POST /api/pvp  { action, initData?, pid?, room?, ... }
 *
 *   action: "create" { minutes, inc, name }        -> { ok, room }
 *   action: "join"   { room, name }                -> { ok, room }
 *   action: "state"  { room }                      -> { ok, room }
 *   action: "move"   { room, fen, uci }            -> { ok, room }
 *   action: "resign" { room }                      -> { ok, room }
 *   action: "leave"  { room }                      -> { ok }
 *
 * Kimmisor: Telegram ichida `initData` dan olinadi, brauzerda esa `pid`
 * (qurilmada saqlanadigan tasodifiy belgi).
 *
 * Xonalar bazada (TURSO_*) saqlanadi; baza bo'lmasa xotirada — o'sha server
 * nusxasi ichida. Ikki qurilma bir server nusxasiga tushishi kerak, shuning
 * uchun ishlab chiqarishda baza kerak.
 */
import crypto from 'node:crypto';
import { START_ELO, nextElo, outcomeOf, pickWaiting } from './_elo.js';
import { ensureSchema, rateLimit, readJson, sql, storeReady } from './_store.js';
import { verifyInitData } from './_tg.js';

/** Rus shashkasi boshlang'ich holati (src/engine/rules.ts bilan bir xil). */
const START_FEN =
  'W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,Wc3,We3,Wg3:Bb6,Bd6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8';

const COLS =
  'id, fen, turn, moves, white, white_name, black, black_name, minutes, inc_ms, status, result, white_ms, black_ms, turn_at, created_at, draw_offered_by, last_move_at, white_elo, black_elo, rated';

const mem = new Map();
/** Reytinglar: baza bo'lmasa shu yerda saqlanadi. */
const memRatings = new Map();
let schemaDone = false;
const ROOM_TTL = 3 * 60 * 60 * 1000;

async function db() {
  if (!storeReady()) return false;
  if (schemaDone) return true;
  await ensureSchema();
  const res = await sql(
    `CREATE TABLE IF NOT EXISTS pvp_rooms (
       id TEXT PRIMARY KEY,
       fen TEXT NOT NULL,
       turn TEXT NOT NULL,
       moves TEXT NOT NULL,
       white TEXT,
       white_name TEXT,
       black TEXT,
       black_name TEXT,
       minutes INTEGER NOT NULL,
       inc_ms INTEGER NOT NULL,
       status TEXT NOT NULL,
       result TEXT,
       white_ms INTEGER NOT NULL,
       black_ms INTEGER NOT NULL,
       turn_at TEXT NOT NULL,
       created_at TEXT NOT NULL,
       draw_offered_by TEXT,
       last_move_at TEXT,
       white_elo INTEGER NOT NULL DEFAULT 1000,
       black_elo INTEGER NOT NULL DEFAULT 1000,
       rated INTEGER NOT NULL DEFAULT 0
     )`,
  );
  const ratings = await sql(
    `CREATE TABLE IF NOT EXISTS pvp_ratings (
       pid TEXT PRIMARY KEY,
       elo INTEGER NOT NULL,
       games INTEGER NOT NULL,
       wins INTEGER NOT NULL,
       losses INTEGER NOT NULL,
       draws INTEGER NOT NULL,
       updated_at TEXT NOT NULL
     )`,
  );
  if (res.ok) {
    // Eski jadvallarga yangi ustunlarni qo'shamiz (xato bo'lsa e'tiborsiz).
    await sql('ALTER TABLE pvp_rooms ADD COLUMN draw_offered_by TEXT');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN last_move_at TEXT');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN white_elo INTEGER NOT NULL DEFAULT 1000');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN black_elo INTEGER NOT NULL DEFAULT 1000');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN rated INTEGER NOT NULL DEFAULT 0');
  }
  schemaDone = res.ok && ratings.ok;
  return schemaDone;
}

/** O'yinchining joriy reytingi (yangi hisob — 1000). */
async function ratingOf(pid) {
  if (!pid) return START_ELO;
  if (await db()) {
    const res = await sql('SELECT elo FROM pvp_ratings WHERE pid = ?', [pid]);
    const value = res.ok && res.rows[0] ? Number(res.rows[0][0]) : NaN;
    return Number.isFinite(value) && value > 0 ? value : START_ELO;
  }
  return memRatings.get(pid)?.elo ?? START_ELO;
}

/** Bitta partiya natijasini reytingga yozadi. */
async function saveRating(pid, elo, outcome) {
  if (!pid) return;
  const win = outcome === 'win' ? 1 : 0;
  const loss = outcome === 'loss' ? 1 : 0;
  const draw = outcome === 'draw' ? 1 : 0;
  const now = new Date().toISOString();
  if (await db()) {
    await sql(
      `INSERT INTO pvp_ratings (pid, elo, games, wins, losses, draws, updated_at)
       VALUES (?, ?, 1, ?, ?, ?, ?)
       ON CONFLICT(pid) DO UPDATE SET
         elo = excluded.elo,
         games = pvp_ratings.games + 1,
         wins = pvp_ratings.wins + ?,
         losses = pvp_ratings.losses + ?,
         draws = pvp_ratings.draws + ?,
         updated_at = excluded.updated_at`,
      [pid, elo, win, loss, draw, now, win, loss, draw],
    );
    return;
  }
  const prev = memRatings.get(pid) ?? { elo: START_ELO, games: 0, wins: 0, losses: 0, draws: 0 };
  memRatings.set(pid, {
    elo,
    games: prev.games + 1,
    wins: prev.wins + win,
    losses: prev.losses + loss,
    draws: prev.draws + draw,
  });
}

/** Tugagan xonani bir marta reytingga yozadi. */
async function settleRating(room) {
  if (room.rated || room.status !== 'finished' || !room.result) return room;
  const score = room.result === 'draw' ? 0.5 : room.result === 'white' ? 1 : 0;
  const whiteElo = Number(room.white_elo ?? START_ELO) || START_ELO;
  const blackElo = Number(room.black_elo ?? START_ELO) || START_ELO;
  await saveRating(room.white, nextElo(whiteElo, blackElo, score), outcomeOf(score));
  await saveRating(room.black, nextElo(blackElo, whiteElo, 1 - score), outcomeOf(1 - score));
  return { ...room, rated: 1 };
}

/** O'yinni yakunlaydi: natija, reyting va saqlash. */
async function finishRoom(room, result) {
  const settled = await settleRating({ ...room, status: 'finished', result, draw_offered_by: null });
  await saveRoom(settled);
  return settled;
}

const fromRow = ([
  id,
  fen,
  turn,
  moves,
  white,
  whiteName,
  black,
  blackName,
  minutes,
  incMs,
  status,
  result,
  whiteMs,
  blackMs,
  turnAt,
  createdAt,
  drawOfferedBy,
  lastMoveAt,
  whiteElo,
  blackElo,
  rated,
]) => ({
  id,
  fen,
  turn,
  moves: safeMoves(moves),
  white: white ?? null,
  white_name: whiteName ?? null,
  black: black ?? null,
  black_name: blackName ?? null,
  minutes: Number(minutes ?? 5),
  inc_ms: Number(incMs ?? 0),
  status,
  result: result ?? null,
  white_ms: Number(whiteMs ?? 0),
  black_ms: Number(blackMs ?? 0),
  turn_at: turnAt,
  created_at: createdAt,
  draw_offered_by: drawOfferedBy ?? null,
  last_move_at: lastMoveAt ?? null,
  white_elo: Number(whiteElo ?? START_ELO) || START_ELO,
  black_elo: Number(blackElo ?? START_ELO) || START_ELO,
  rated: Number(rated ?? 0) || 0,
});

function safeMoves(raw) {
  try {
    const parsed = JSON.parse(String(raw ?? '[]'));
    return Array.isArray(parsed) ? parsed.map(String).slice(0, 400) : [];
  } catch {
    return [];
  }
}

async function loadRoom(id) {
  if (!id) return null;
  if (await db()) {
    const res = await sql(`SELECT ${COLS} FROM pvp_rooms WHERE id = ?`, [String(id).toUpperCase()]);
    return res.ok && res.rows[0] ? fromRow(res.rows[0]) : null;
  }
  return mem.get(String(id).toUpperCase()) ?? null;
}

async function saveRoom(room) {
  if (await db()) {
    const exists = await loadRoom(room.id);
    if (exists) {
      return sql(
        `UPDATE pvp_rooms SET fen = ?, turn = ?, moves = ?, white = ?, white_name = ?, black = ?, black_name = ?, status = ?, result = ?, white_ms = ?, black_ms = ?, turn_at = ?, draw_offered_by = ?, last_move_at = ?, white_elo = ?, black_elo = ?, rated = ? WHERE id = ?`,
        [
          room.fen,
          room.turn,
          JSON.stringify(room.moves),
          room.white,
          room.white_name,
          room.black,
          room.black_name,
          room.status,
          room.result,
          room.white_ms,
          room.black_ms,
          room.turn_at,
          room.draw_offered_by ?? null,
          room.last_move_at ?? null,
          room.white_elo ?? START_ELO,
          room.black_elo ?? START_ELO,
          room.rated ?? 0,
          room.id,
        ],
      );
    }
    return sql(`INSERT INTO pvp_rooms (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
      room.id,
      room.fen,
      room.turn,
      JSON.stringify(room.moves),
      room.white,
      room.white_name,
      room.black,
      room.black_name,
      room.minutes,
      room.inc_ms,
      room.status,
      room.result,
      room.white_ms,
      room.black_ms,
      room.turn_at,
      room.created_at,
      room.draw_offered_by ?? null,
      room.last_move_at ?? null,
      room.white_elo ?? START_ELO,
      room.black_elo ?? START_ELO,
      room.rated ?? 0,
    ]);
  }
  mem.set(room.id, room);
  return { ok: true };
}

async function removeRoom(id) {
  if (await db()) {
    await sql('DELETE FROM pvp_rooms WHERE id = ?', [id]);
    return;
  }
  mem.delete(id);
}

const other = (side) => (side === 'white' ? 'black' : 'white');
const sideOf = (room, pid) => (room.white === pid ? 'white' : room.black === pid ? 'black' : null);

/** Soatni yurgizadi. Vaqt tugasa o'yinni yopadi. */
function tick(room) {
  if (room.status !== 'playing') return room;
  const key = room.turn === 'white' ? 'white_ms' : 'black_ms';
  const now = new Date().toISOString();
  const left = room[key] - (Date.now() - Date.parse(room.turn_at));
  if (left > 0) return { ...room, [key]: left, turn_at: now };
  return {
    ...room,
    [key]: 0,
    status: 'finished',
    result: other(room.turn),
  };
}

function view(room, pid) {
  const live = tick(room);
  const side = sideOf(live, pid);
  const whiteElo = Number(live.white_elo ?? START_ELO) || START_ELO;
  const blackElo = Number(live.black_elo ?? START_ELO) || START_ELO;
  const done = live.status === 'finished' && Boolean(live.result);
  const scoreOf = (s) => (live.result === 'draw' ? 0.5 : live.result === s ? 1 : 0);
  const eloOfSide = (s) => {
    const mine = s === 'white' ? whiteElo : blackElo;
    if (!done) return mine;
    return nextElo(mine, s === 'white' ? blackElo : whiteElo, scoreOf(s));
  };
  const yourElo = side ? eloOfSide(side) : whiteElo;
  const oppElo = side ? eloOfSide(other(side)) : blackElo;
  return {
    id: live.id,
    fen: live.fen,
    turn: live.turn,
    moves: live.moves,
    white: live.white_name,
    black: live.black_name,
    minutes: live.minutes,
    inc: Math.round(live.inc_ms / 1000),
    status: live.status,
    result: live.result,
    you: sideOf(live, pid),
    whiteLeft: live.white_ms,
    blackLeft: live.black_ms,
    turnAt: live.turn_at,
    lastMoveAt: live.last_move_at ?? null,
    moveVersion: live.moves.length,
    drawOffer: live.draw_offered_by ? (live.draw_offered_by === pid ? 'you' : 'them') : null,
    whiteElo,
    blackElo,
    yourElo,
    oppElo,
    eloDelta: side && done ? yourElo - (side === 'white' ? whiteElo : blackElo) : 0,
    serverNow: Date.now(),
  };
}

/** Yangi kutayotgan xona quradi. */
function newRoom(id, me, minutes, incMs, myElo) {
  const now = new Date().toISOString();
  return {
    id,
    fen: START_FEN,
    turn: 'white',
    moves: [],
    white: me.pid,
    white_name: me.name,
    white_elo: myElo,
    black: null,
    black_name: null,
    black_elo: START_ELO,
    minutes,
    inc_ms: incMs,
    status: 'waiting',
    result: null,
    white_ms: minutes * 60_000,
    black_ms: minutes * 60_000,
    turn_at: now,
    created_at: now,
    draw_offered_by: null,
    last_move_at: now,
    rated: 0,
  };
}

/** Reytingi yaqin kutayotgan xonani topadi. */
async function findWaiting(minutes, incMs, myElo, myPid) {
  let rooms = [];
  if (await db()) {
    const res = await sql(
      `SELECT ${COLS} FROM pvp_rooms WHERE status = 'waiting' AND minutes = ? AND inc_ms = ? ORDER BY created_at ASC LIMIT 30`,
      [minutes, incMs],
    );
    if (!res.ok) return null;
    rooms = res.rows.map(fromRow);
  } else {
    rooms = [...mem.values()];
  }
  return pickWaiting(rooms, myElo, myPid, minutes, incMs);
}

function roomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(5);
  let out = '';
  for (const byte of bytes) out += alphabet[byte % alphabet.length];
  return out;
}

function cleanName(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .trim()
    .slice(0, 24);
}

function identify(body) {
  const verified = body.initData ? verifyInitData(String(body.initData)) : null;
  if (verified?.user?.id) {
    const name =
      cleanName([verified.user.first_name, verified.user.last_name].filter(Boolean).join(' ')) ||
      (verified.user.username ? `@${verified.user.username}` : 'O‘yinchi');
    return { pid: `tg:${verified.user.id}`, name };
  }
  const pid = String(body.pid ?? '')
    .replace(/[^a-zA-Z0-9-]/g, '')
    .slice(0, 40);
  if (!pid) return null;
  return { pid: `dev:${pid}`, name: cleanName(body.name) || 'O‘yinchi' };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method' });
  }

  const body = readJson(req, 4000);
  if (!body) return res.status(400).json({ ok: false, error: 'bad-json' });

  const me = identify(body);
  if (!me) return res.status(401).json({ ok: false, error: 'who', message: 'Kimligingiz aniqlanmadi.' });

  // Mijoz holatni har 1.5 sekundda so'raydi: limit o'yinchiga qarab, keng.
  if (!rateLimit(`pvp:${me.pid}`, 6000, 60 * 60 * 1000)) {
    return res.status(429).json({ ok: false, error: 'busy', message: 'Juda ko‘p so‘rov.' });
  }

  const action = String(body.action ?? 'state').trim();

  if (action === 'create' || action === 'quick') {
    const minutes = Math.max(1, Math.min(60, Math.round(Number(body.minutes) || 5)));
    const inc = Math.max(0, Math.min(60, Math.round(Number(body.inc) || 0)));
    const myElo = await ratingOf(me.pid);

    // Tez o'yin: avval reytingi yaqin raqib qidiriladi, keyin o'zimiz kutamiz.
    if (action === 'quick') {
      const found = await findWaiting(minutes, inc * 1000, myElo, me.pid);
      if (found) {
        const joined = {
          ...found,
          black: me.pid,
          black_name: me.name,
          black_elo: myElo,
          status: 'playing',
          turn_at: new Date().toISOString(),
        };
        await saveRoom(joined);
        return res.status(200).json({ ok: true, matched: true, room: view(joined, me.pid) });
      }
    }

    let id = roomCode();
    for (let i = 0; i < 5; i++) {
      if (!(await loadRoom(id))) break;
      id = roomCode();
    }
    const room = newRoom(id, me, minutes, inc * 1000, myElo);
    await saveRoom(room);
    sweep();
    return res.status(200).json({ ok: true, matched: false, room: view(room, me.pid) });
  }

  if (action === 'rating') {
    const elo = await ratingOf(me.pid);
    return res.status(200).json({ ok: true, elo });
  }

  const id = String(body.room ?? '').toUpperCase().slice(0, 8);
  const room = await loadRoom(id);
  if (!room) return res.status(404).json({ ok: false, error: 'not-found', message: 'Xona topilmadi.' });

  if (action === 'join') {
    if (room.black === me.pid) return res.status(200).json({ ok: true, room: view(room, me.pid) });
    if (!room.black && room.status === 'waiting') {
      room.black = me.pid;
      room.black_name = me.name;
      room.black_elo = await ratingOf(me.pid);
      room.status = 'playing';
      room.turn_at = new Date().toISOString();
      await saveRoom(room);
      return res.status(200).json({ ok: true, room: view(room, me.pid) });
    }
    if (room.white === me.pid) return res.status(200).json({ ok: true, room: view(room, me.pid) });
    return res.status(409).json({ ok: false, error: 'full', message: 'Xona to‘la.' });
  }

  const side = sideOf(room, me.pid);
  if (!side) return res.status(403).json({ ok: false, error: 'not-player', message: 'Bu xonada siz yo‘qsiz.' });

  if (action === 'state') {
    const live = tick(room);
    // Soatni har so'rovda bazaga yozmaymiz: parallel so'rov eski yurishni
    // ustiga yozib yuborishi mumkin. Faqat vaqt tugab o'yin yakunlanganda yozamiz.
    if (live.status !== room.status) {
      const settled = live.status === 'finished' ? await settleRating(live) : live;
      await saveRoom(settled);
      return res.status(200).json({ ok: true, room: view(settled, me.pid) });
    }
    return res.status(200).json({ ok: true, room: view(live, me.pid) });
  }

  if (action === 'move') {
    if (room.status !== 'playing') {
      return res.status(409).json({ ok: false, error: 'not-playing', message: 'O‘yin boshlanmagan.' });
    }
    if (room.turn !== side) {
      return res.status(409).json({ ok: false, error: 'turn', message: 'Hozir sizning navbatingiz emas.' });
    }
    const fen = String(body.fen ?? '');
    if (!/^[WB]:/.test(fen) || fen.length > 400) {
      return res.status(400).json({ ok: false, error: 'fen' });
    }

    const elapsed = Date.now() - Date.parse(room.turn_at);
    const key = side === 'white' ? 'white_ms' : 'black_ms';
    const left = room[key] - elapsed;
    if (left <= 0) {
      const dead = await finishRoom({ ...room, [key]: 0 }, other(side));
      return res.status(200).json({ ok: true, room: view(dead, me.pid) });
    }

    const uci = String(body.uci ?? '').slice(0, 40);
    const now = new Date().toISOString();
    const next = {
      ...room,
      fen,
      [key]: left + room.inc_ms,
      turn: other(side),
      turn_at: now,
      last_move_at: now,
      draw_offered_by: null,
      moves: [...room.moves, uci].slice(0, 400),
    };
    await saveRoom(next);
    return res.status(200).json({ ok: true, room: view(next, me.pid) });
  }

  if (action === 'draw') {
    if (room.status !== 'playing') {
      return res.status(409).json({ ok: false, error: 'not-playing', message: 'O‘yin boshlanmagan.' });
    }
    if (room.draw_offered_by && room.draw_offered_by !== me.pid) {
      return res.status(409).json({ ok: false, error: 'pending', message: 'Raqib allaqachon taklif yuborgan.' });
    }
    const asked = { ...room, draw_offered_by: me.pid };
    await saveRoom(asked);
    return res.status(200).json({ ok: true, room: view(asked, me.pid) });
  }

  if (action === 'draw-accept') {
    if (room.status !== 'playing' || !room.draw_offered_by || room.draw_offered_by === me.pid) {
      return res.status(409).json({ ok: false, error: 'no-offer', message: 'Durrang taklifi yo‘q.' });
    }
    const done = await finishRoom(room, 'draw');
    return res.status(200).json({ ok: true, room: view(done, me.pid) });
  }

  if (action === 'draw-decline') {
    const cleared = { ...room, draw_offered_by: null };
    await saveRoom(cleared);
    return res.status(200).json({ ok: true, room: view(cleared, me.pid) });
  }

  if (action === 'resign') {
    const done = await finishRoom(room, other(side));
    return res.status(200).json({ ok: true, room: view(done, me.pid) });
  }

  if (action === 'leave') {
    if (room.status === 'waiting' && room.white === me.pid) {
      await removeRoom(room.id);
      return res.status(200).json({ ok: true });
    }
    const opponent = sideOf(room, room.white === me.pid ? room.black : room.white);
    if (opponent && room.status === 'playing') {
      await finishRoom(room, opponent);
      return res.status(200).json({ ok: true });
    }
    return res.status(200).json({ ok: true });
  }

  return res.status(400).json({ ok: false, error: 'action' });
}

/** Eski xonalarni tozalaydi (xotira to'lib ketmasin). */
function sweep() {
  const now = Date.now();
  for (const [id, room] of mem) {
    if (now - Date.parse(room.created_at) > ROOM_TTL) mem.delete(id);
  }
}
