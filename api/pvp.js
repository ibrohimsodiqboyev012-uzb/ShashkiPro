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
import { clientIp, ensureSchema, rateLimit, readJson, sql, storeReady } from './_store.js';
import { verifyInitData } from './_tg.js';

/** Rus shashkasi boshlang'ich holati (src/engine/rules.ts bilan bir xil). */
const START_FEN =
  'W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,Wc3,We3,Wg3:Bb6,Bd6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8';

const COLS =
  'id, fen, turn, moves, white, white_name, black, black_name, minutes, inc_ms, status, result, white_ms, black_ms, turn_at, created_at, draw_offered_by, last_move_at';

const mem = new Map();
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
       last_move_at TEXT
     )`,
  );
  if (res.ok) {
    // Eski jadvallarga yangi ustunlarni qo'shamiz (xato bo'lsa e'tiborsiz).
    await sql('ALTER TABLE pvp_rooms ADD COLUMN draw_offered_by TEXT');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN last_move_at TEXT');
  }
  schemaDone = res.ok;
  return schemaDone;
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
        `UPDATE pvp_rooms SET fen = ?, turn = ?, moves = ?, white = ?, white_name = ?, black = ?, black_name = ?, status = ?, result = ?, white_ms = ?, black_ms = ?, turn_at = ?, draw_offered_by = ?, last_move_at = ? WHERE id = ?`,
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
          room.id,
        ],
      );
    }
    return sql(`INSERT INTO pvp_rooms (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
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
    serverNow: Date.now(),
  };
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

  if (action === 'create') {
    const minutes = Math.max(1, Math.min(60, Math.round(Number(body.minutes) || 5)));
    const inc = Math.max(0, Math.min(60, Math.round(Number(body.inc) || 0)));
    const now = new Date().toISOString();
    let id = roomCode();
    for (let i = 0; i < 5; i++) {
      if (!(await loadRoom(id))) break;
      id = roomCode();
    }
    const room = {
      id,
      fen: START_FEN,
      turn: 'white',
      moves: [],
      white: me.pid,
      white_name: me.name,
      black: null,
      black_name: null,
      minutes,
      inc_ms: inc * 1000,
      status: 'waiting',
      result: null,
      white_ms: minutes * 60_000,
      black_ms: minutes * 60_000,
      turn_at: now,
      created_at: now,
      draw_offered_by: null,
      last_move_at: now,
    };
    await saveRoom(room);
    sweep();
    return res.status(200).json({ ok: true, room: view(room, me.pid) });
  }

  const id = String(body.room ?? '').toUpperCase().slice(0, 8);
  const room = await loadRoom(id);
  if (!room) return res.status(404).json({ ok: false, error: 'not-found', message: 'Xona topilmadi.' });

  if (action === 'join') {
    if (room.black === me.pid) return res.status(200).json({ ok: true, room: view(room, me.pid) });
    if (!room.black && room.status === 'waiting') {
      room.black = me.pid;
      room.black_name = me.name;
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
      await saveRoom(live);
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
      const dead = { ...room, [key]: 0, status: 'finished', result: other(side) };
      await saveRoom(dead);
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
    const done = { ...room, status: 'finished', result: 'draw', draw_offered_by: null };
    await saveRoom(done);
    return res.status(200).json({ ok: true, room: view(done, me.pid) });
  }

  if (action === 'draw-decline') {
    const cleared = { ...room, draw_offered_by: null };
    await saveRoom(cleared);
    return res.status(200).json({ ok: true, room: view(cleared, me.pid) });
  }

  if (action === 'resign') {
    const done = { ...room, status: 'finished', result: other(side) };
    await saveRoom(done);
    return res.status(200).json({ ok: true, room: view(done, me.pid) });
  }

  if (action === 'leave') {
    if (room.status === 'waiting' && room.white === me.pid) {
      await removeRoom(room.id);
      return res.status(200).json({ ok: true });
    }
    const opponent = sideOf(room, room.white === me.pid ? room.black : room.white);
    if (opponent && room.status === 'playing') {
      const done = { ...room, status: 'finished', result: opponent };
      await saveRoom(done);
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
