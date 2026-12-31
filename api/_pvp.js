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
 * Kimmisor: faqat imzosi tekshirilgan Telegram `initData` (`tg:<id>`).
 * Telegram tashqarisida (brauzer) `pid` bilan mehmon bo'lib o'ynash mumkin,
 * lekin mehmonning reytingi yo'q va u reyting jadvaliga yozilmaydi.
 *
 * Xonalar bazada (TURSO_*) saqlanadi; baza bo'lmasa xotirada — o'sha server
 * nusxasi ichida. Ikki qurilma bir server nusxasiga tushishi kerak, shuning
 * uchun ishlab chiqarishda baza kerak.
 */
import crypto from 'node:crypto';
import { announceChallengeResult, esc, startAppUrl } from './_botdata.js';
import { announceQuickSearch, cancelQuickSearchAd, completeQuickSearchAd } from './_quickAd.js';
import { payReferralAfterGame } from './_referral.js';
import { START_ELO, outcomeOf, pickWaiting } from './_elo.js';
import { medalsForPids } from './_medals.js';
import { arenaOpen, createArenaRoom, findArenaRoom, isArenaJoined, recordArenaResult } from './_tournament.js';
import { ensureSchema, ensureTelegramId, ensureTelegramIdUnique, mergeDuplicateTelegramIds, rateLimit, readJson, sql, storeReady } from './_store.js';
import { tgCall, tgPlayer } from './_tg.js';

/** Rus shashkasi boshlang'ich holati (src/engine/rules.ts bilan bir xil). */
const START_FEN =
  'W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,Wc3,We3,Wg3:Bb6,Bd6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8';

const IDF_DEBUTS = [
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wc3,We3,Wg3,Wb4:Bc5,Bd6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wc3,We3,Wg3,Wb4:Ba5,Bd6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wc3,We3,Wg3,Wb4:Be5,Bb6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wc3,We3,Wg3,Wb4:Bc5,Bb6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wc3,We3,Wg3,Wb4:Bg5,Bb6,Bd6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wc3,We3,Wg3,Wb4:Be5,Bb6,Bd6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wc3,We3,Wg3,Wb4:Bg5,Bb6,Bd6,Bf6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,We3,Wg3,Wd4:Bc5,Bd6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,We3,Wg3,Wd4:Ba5,Bd6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,We3,Wg3,Wd4:Be5,Bb6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,We3,Wg3,Wd4:Bc5,Bb6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,We3,Wg3,Wd4:Bg5,Bb6,Bd6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,We3,Wg3,Wd4:Be5,Bb6,Bd6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,We3,Wg3,Wd4:Bg5,Bb6,Bd6,Bf6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,We3,Wg3,Wb4:Bc5,Bd6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,We3,Wg3,Wb4:Ba5,Bd6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,We3,Wg3,Wb4:Be5,Bb6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,We3,Wg3,Wb4:Bc5,Bb6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,We3,Wg3,Wb4:Bg5,Bb6,Bd6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,We3,Wg3,Wb4:Be5,Bb6,Bd6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,We3,Wg3,Wb4:Bg5,Bb6,Bd6,Bf6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,Wc3,Wg3,Wf4:Bc5,Bd6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,Wc3,Wg3,Wf4:Ba5,Bd6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8",
  "W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,Wc3,Wg3,Wf4:Be5,Bb6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8"
];

const COLS =
  'id, fen, turn, moves, white, white_name, black, black_name, minutes, inc_ms, status, result, white_ms, black_ms, turn_at, created_at, draw_offered_by, last_move_at, white_elo, black_elo, rated, move_log, is_private, variant, pos_log, quiet_plies, nocap_plies, result_reason, white_seen, black_seen, white_draws, black_draws, draw_offered_at';

/** Reyting: g'alaba +15, mag'lubiyat -15, durrang 0. */
const ELO_STAKE = 15;
/** Raqib 35 sekund javob bermasa — texnik mag'lubiyat. */
const AFK_MS = 35_000;
/** Durang taklifi 15 sekund turadi. */
const DRAW_OFFER_MS = 15_000;
/** Bitta o'yinda ko'pi bilan 2 marta durang taklif qilinadi. */
const MAX_DRAW_OFFERS = 2;
/** «Men shu yerdaman» belgisi shu oraliqda bir marta yoziladi. */
const SEEN_EVERY_MS = 10_000;

const mem = new Map();
/** Reytinglar: baza bo'lmasa shu yerda saqlanadi. */
const memRatings = new Map();
/** Tugagan o'yinlar: baza bo'lmasa shu yerda saqlanadi. */
const memHistory = new Map();
let schemaDone = false;
const ROOM_TTL = 3 * 60 * 60 * 1000;

async function db() {
  if (!storeReady()) return false;
  if (schemaDone) return true;
  await ensureSchema();
  await ensureTelegramId();
  await mergeDuplicateTelegramIds();
  await ensureTelegramIdUnique();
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
       rated INTEGER NOT NULL DEFAULT 0,
       is_private INTEGER NOT NULL DEFAULT 0,
       variant TEXT NOT NULL DEFAULT 'standard',
       pos_log TEXT,
       quiet_plies INTEGER NOT NULL DEFAULT 0,
       nocap_plies INTEGER NOT NULL DEFAULT 0,
       result_reason TEXT,
       white_seen TEXT,
       black_seen TEXT,
       white_draws INTEGER NOT NULL DEFAULT 0,
       black_draws INTEGER NOT NULL DEFAULT 0,
       draw_offered_at TEXT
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
  const history = await sql(
    `CREATE TABLE IF NOT EXISTS game_history (
       id TEXT PRIMARY KEY,
       white_id TEXT,
       white_name TEXT,
       black_id TEXT,
       black_name TEXT,
       winner TEXT,
       result_reason TEXT,
       moves_json TEXT NOT NULL,
       time_control TEXT,
       played_at DATETIME DEFAULT CURRENT_TIMESTAMP
     )`,
  );
  if (res.ok) {
    // Eski jadvallarga yangi ustunlarni qo'shamiz (xato bo'lsa e'tiborsiz).
    await sql('ALTER TABLE pvp_rooms ADD COLUMN draw_offered_by TEXT');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN last_move_at TEXT');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN white_elo INTEGER NOT NULL DEFAULT 1000');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN black_elo INTEGER NOT NULL DEFAULT 1000');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN rated INTEGER NOT NULL DEFAULT 0');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN move_log TEXT');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN is_private INTEGER NOT NULL DEFAULT 0');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN variant TEXT NOT NULL DEFAULT \'standard\'');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN pos_log TEXT');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN quiet_plies INTEGER NOT NULL DEFAULT 0');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN nocap_plies INTEGER NOT NULL DEFAULT 0');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN result_reason TEXT');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN white_seen TEXT');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN black_seen TEXT');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN white_draws INTEGER NOT NULL DEFAULT 0');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN black_draws INTEGER NOT NULL DEFAULT 0');
    await sql('ALTER TABLE pvp_rooms ADD COLUMN draw_offered_at TEXT');
  }
  schemaDone = res.ok && ratings.ok && history.ok;
  return schemaDone;
}

/** `tg:<id>` kalitidan raqamli Telegram id (mehmon uchun `null`). */
const telegramIdOf = (pid) =>
  String(pid ?? '').startsWith('tg:') ? Number(String(pid).slice(3)) || null : null;

/** O'yinchining joriy reytingi (yangi hisob — 1000). Mehmon — doim 1000. */
async function ratingOf(pid) {
  if (!pid || !String(pid).startsWith('tg:')) return START_ELO;
  if (await db()) {
    const tid = telegramIdOf(pid);
    const res = tid
      ? await sql('SELECT elo FROM pvp_ratings WHERE telegram_id = ?', [tid])
      : await sql('SELECT elo FROM pvp_ratings WHERE pid = ?', [pid]);
    const value = res.ok && res.rows[0] ? Number(res.rows[0][0]) : NaN;
    return Number.isFinite(value) && value > 0 ? value : START_ELO;
  }
  return memRatings.get(pid)?.elo ?? START_ELO;
}

/** Bitta partiya natijasini reytingga yozadi. Faqat Telegram profili. */
async function saveRating(pid, elo, outcome) {
  if (!pid || !String(pid).startsWith('tg:')) return;
  const win = outcome === 'win' ? 1 : 0;
  const loss = outcome === 'loss' ? 1 : 0;
  const draw = outcome === 'draw' ? 1 : 0;
  const now = new Date().toISOString();
  if (await db()) {
    await sql(
      `INSERT INTO pvp_ratings (pid, telegram_id, elo, games, wins, losses, draws, updated_at)
       VALUES (?, ?, ?, 1, ?, ?, ?, ?)
       ON CONFLICT(telegram_id) DO UPDATE SET
         pid = excluded.pid,
         telegram_id = excluded.telegram_id,
         elo = excluded.elo,
         games = pvp_ratings.games + 1,
         wins = pvp_ratings.wins + ?,
         losses = pvp_ratings.losses + ?,
         draws = pvp_ratings.draws + ?,
         updated_at = excluded.updated_at`,
      [pid, telegramIdOf(pid), elo, win, loss, draw, now, win, loss, draw],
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

/** Yangi reyting: g'alaba +15, mag'lubiyat -15, durrang o'zgarmaydi. */
function eloAfter(elo, score) {
  const base = Number(elo) || START_ELO;
  const delta = score === 0.5 ? 0 : score === 1 ? ELO_STAKE : -ELO_STAKE;
  return Math.min(4000, Math.max(100, Math.round(base + delta)));
}

/** Tugagan xonani bir marta reytingga yozadi. */
async function settleRating(room) {
  if (room.rated || room.status !== 'finished' || !room.result) return room;
  const score = room.result === 'draw' ? 0.5 : room.result === 'white' ? 1 : 0;
  const whiteElo = Number(room.white_elo ?? START_ELO) || START_ELO;
  const blackElo = Number(room.black_elo ?? START_ELO) || START_ELO;
  await saveRating(room.white, eloAfter(whiteElo, score), outcomeOf(score));
  await saveRating(room.black, eloAfter(blackElo, 1 - score), outcomeOf(1 - score));
  // Referal bonusi: birinchi partiya tugagach, ikki tomonga ham.
  await payReferralAfterGame(room.white).catch(() => false);
  await payReferralAfterGame(room.black).catch(() => false);
  return { ...room, rated: 1 };
}

/** Yurishlarni "from/to/captured/isKing" ko'rinishida saqlaydi. */
async function saveHistory(room, reason) {
  if (room.status !== 'finished' || !room.result) return;
  const log = (room.move_log ?? []).length
    ? room.move_log
    : (room.moves ?? []).map((uci) => {
        const parts = String(uci).match(/\d+/g) ?? [];
        const from = Number(parts[0]);
        const to = Number(parts[1]);
        if (!Number.isInteger(from) || !Number.isInteger(to)) return null;
        return { from, to, path: [from, to], captured: [], isKing: false };
      });
  const moves = log.filter(Boolean);
  if (!moves.length) return;
  const timeControl = `${room.minutes}+${Math.round(Number(room.inc_ms ?? 0) / 1000)}`;
  const playedAt = new Date().toISOString();
  if (await db()) {
    // Bitta o'yin ikki marta yozilmasin.
    await sql(
      `INSERT OR IGNORE INTO game_history
         (id, white_id, white_name, black_id, black_name, winner, result_reason, moves_json, time_control, played_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        room.id,
        room.white,
        room.white_name ?? 'Oq',
        room.black,
        room.black_name ?? 'Qora',
        room.result,
        reason ?? 'finish',
        JSON.stringify(moves),
        timeControl,
        playedAt,
      ],
    );
    return;
  }
  if (memHistory.has(room.id)) return;
  memHistory.set(room.id, {
    id: room.id,
    white: room.white,
    whiteName: room.white_name ?? 'Oq',
    black: room.black,
    blackName: room.black_name ?? 'Qora',
    winner: room.result,
    reason: reason ?? 'finish',
    moves,
    timeControl,
    playedAt,
  });
}

/** O'yinni yakunlaydi: natija, reyting, tarix va saqlash. */
async function finishRoom(room, result, reason) {
  const settled = await settleRating({
    ...room,
    status: 'finished',
    result,
    result_reason: reason,
    draw_offered_by: null,
    draw_offered_at: null,
  });
  const ranked = settled.rated ? settled : { ...settled, rated: 1 };
  await saveHistory(ranked, reason);
  await saveRoom(ranked);
  // Guruhdagi /play jangi bo'lsa, natijani guruhga e'lon qilamiz.
  try {
    await announceChallengeResult(ranked);
  } catch {
    /* e'lon yuborilmasa ham o'yin natijasi saqlanadi */
  }
  // Arena turniri o'yini bo'lsa, ochko yoziladi.
  try {
    await recordArenaResult(ranked);
  } catch {
    /* ochko yozilmasa ham o'yin natijasi saqlanadi */
  }
  return ranked;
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
  moveLog,
  isPrivate,
  variant,
  posLog,
  quietPlies,
  nocapPlies,
  resultReason,
  whiteSeen,
  blackSeen,
  whiteDraws,
  blackDraws,
  drawOfferedAt,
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
  move_log: safeLog(moveLog),
  is_private: Number(isPrivate ?? 0) || 0,
  variant: String(variant ?? 'standard'),
  pos_log: safePosLog(posLog),
  quiet_plies: Number(quietPlies ?? 0) || 0,
  nocap_plies: Number(nocapPlies ?? 0) || 0,
  result_reason: resultReason ?? null,
  white_seen: whiteSeen ?? null,
  black_seen: blackSeen ?? null,
  white_draws: Number(whiteDraws ?? 0) || 0,
  black_draws: Number(blackDraws ?? 0) || 0,
  draw_offered_at: drawOfferedAt ?? null,
});

/** Yurish tafsilotlari (from, to, path, captured, isKing). */
function safeLog(raw) {
  try {
    const parsed = JSON.parse(String(raw ?? '[]'));
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((m) => m && Number.isInteger(Number(m.from)) && Number.isInteger(Number(m.to)))
      .map((m) => ({
        from: Number(m.from),
        to: Number(m.to),
        path: Array.isArray(m.path) ? m.path.map(Number).filter(isSquare) : [Number(m.from), Number(m.to)],
        captured: Array.isArray(m.captured) ? m.captured.map(Number).filter(isSquare) : [],
        isKing: Boolean(m.isKing),
      }))
      .slice(0, 400);
  } catch {
    return [];
  }
}

function countPieces(fen) {
  const text = String(fen ?? '');
  // Count piece tokens after color group.
  let count = 0;
  const parts = text.split(':');
  for (let i = 1; i < parts.length; i++) {
    const raw = parts[i].trim();
    if (!raw) continue;
    for (const tok of raw.split(/[,;\s]+/)) {
      if (!tok.trim()) continue;
      // strip leading color letter
      const t = tok.trim().replace(/^[WBwb]/, '');
      if (/[a-h]\d|[0-9]/.test(t)) count++;
    }
  }
  return count;
}

function isSquare(n) {
  return Number.isInteger(n) && n >= 0 && n < 64;
}

const FILES = 'abcdefgh';

/** FEN taxtasini o'qiydi: `W:Wa1,Wc1:Bb6,Bd8` -> { turn, board }. */
function parseBoard(fen) {
  const text = String(fen ?? '').trim();
  const match = text.match(/^([WB]):(.*)$/);
  if (!match) return null;
  const turn = match[1];
  const board = new Map();
  const groups = match[2].split(':');
  groups.forEach((group, index) => {
    const fallback = index === 0 ? 'W' : 'B';
    for (const raw of group.split(/[,;\s]+/)) {
      const tok = raw.trim();
      if (!tok) continue;
      const m = tok.match(/^([WB])?([a-h][1-8])(K?)$/i);
      if (!m) continue;
      board.set(m[2].toLowerCase(), {
        color: (m[1] ? m[1].toUpperCase() : fallback),
        king: m[3].toUpperCase() === 'K',
      });
    }
  });
  return { turn, board };
}

/**
 * Navbatdagi tomonning kamida bitta yurishi bormi?
 *
 * Dona qolmagan yoki hamma dona bloklangan bo'lsa `false` — o'yin shu yerda
 * tugaydi, navbat kutishning hojati yo'q. Faqat mavjudlik tekshiriladi,
 * yurish ro'yxati tuzilmaydi (server uchun yetarli va arzon).
 */
export function sideHasMove(fen) {
  const parsed = parseBoard(fen);
  // Format tushunilmasa, o'yinni to'xtatmaymiz.
  if (!parsed) return true;
  const { turn, board } = parsed;
  const mine = [...board].filter(([, piece]) => piece.color === turn);
  if (!mine.length) return false;
  const at = (file, rank) => {
    if (file < 0 || file > 7 || rank < 1 || rank > 8) return null;
    return board.get(FILES[file] + rank) ?? null;
  };
  const free = (file, rank) =>
    file >= 0 && file < 8 && rank >= 1 && rank <= 8 && board.get(FILES[file] + rank) === undefined;

  // 1) Urish bormi (rus shashkasida urish majburiy, yo'nalish farqi yo'q).
  for (const [square, piece] of mine) {
    const file = FILES.indexOf(square[0]);
    const rank = Number(square[1]);
    for (const df of [-1, 1]) {
      for (const dr of [-1, 1]) {
        if (!piece.king) {
          const enemy = at(file + df, rank + dr);
          if (enemy && enemy.color !== turn && free(file + df * 2, rank + dr * 2)) return true;
          continue;
        }
        // Damka: to'g'ri chiziq bo'ylab eng yaqin donagacha yuradi.
        let nf = file + df;
        let nr = rank + dr;
        while (nf >= 0 && nf < 8 && nr >= 1 && nr <= 8 && !at(nf, nr)) {
          nf += df;
          nr += dr;
        }
        const enemy = at(nf, nr);
        if (enemy && enemy.color !== turn && free(nf + df, nr + dr)) return true;
      }
    }
  }

  // 2) Oddiy yurish bormi.
  for (const [square, piece] of mine) {
    const file = FILES.indexOf(square[0]);
    const rank = Number(square[1]);
    if (!piece.king) {
      const step = turn === 'W' ? 1 : -1;
      if (free(file - 1, rank + step) || free(file + 1, rank + step)) return true;
      continue;
    }
    for (const df of [-1, 1]) {
      for (const dr of [-1, 1]) {
        let nf = file + df;
        let nr = rank + dr;
        while (nf >= 0 && nf < 8 && nr >= 1 && nr <= 8) {
          if (at(nf, nr)) break;
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Mijoz yuborgan yurish tafsiloti. Eski mijoz faqat "12-28" yuborsa,
 * tosh ma'lumotisiz yoziladi (tahlilda dvigatel yurishni topib oladi).
 */
function moveDetail(raw, uci) {
  const m = raw && typeof raw === 'object' ? raw : null;
  const from = Number(m?.from);
  const to = Number(m?.to);
  if (!isSquare(from) || !isSquare(to)) {
    const parts = String(uci).match(/\d+/g) ?? [];
    const a = Number(parts[0]);
    const b = Number(parts[1]);
    if (!isSquare(a) || !isSquare(b)) return null;
    return { from: a, to: b, path: [a, b], captured: [], isKing: false, fromKing: false };
  }
  const path = Array.isArray(m.path) ? m.path.map(Number).filter(isSquare) : [];
  return {
    from,
    to,
    path: path.length >= 2 ? path : [from, to],
    captured: Array.isArray(m.captured) ? m.captured.map(Number).filter(isSquare) : [],
    isKing: Boolean(m.isKing),
    fromKing: Boolean(m.fromKing ?? m.king ?? m.wasKing),
  };
}

function safePosLog(raw) {
  try {
    const parsed = JSON.parse(String(raw ?? '[]'));
    if (!Array.isArray(parsed)) return [];
    return parsed.map((x) => String(x)).slice(0, 400);
  } catch {
    return [];
  }
}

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
        `UPDATE pvp_rooms SET fen = ?, turn = ?, moves = ?, white = ?, white_name = ?, black = ?, black_name = ?, status = ?, result = ?, result_reason = ?, white_ms = ?, black_ms = ?, turn_at = ?, draw_offered_by = ?, last_move_at = ?, white_elo = ?, black_elo = ?, rated = ?, move_log = ?, is_private = ?, variant = ?, pos_log = ?, quiet_plies = ?, nocap_plies = ?, white_seen = ?, black_seen = ?, white_draws = ?, black_draws = ?, draw_offered_at = ? WHERE id = ?`,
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
          room.result_reason ?? null,
          room.white_ms,
          room.black_ms,
          room.turn_at,
          room.draw_offered_by ?? null,
          room.last_move_at ?? null,
          room.white_elo ?? START_ELO,
          room.black_elo ?? START_ELO,
          room.rated ?? 0,
          JSON.stringify(room.move_log ?? []),
          room.is_private ?? 0,
          room.variant ?? 'standard',
          JSON.stringify(room.pos_log ?? []),
          room.quiet_plies ?? 0,
          room.nocap_plies ?? 0,
          room.white_seen ?? null,
          room.black_seen ?? null,
          room.white_draws ?? 0,
          room.black_draws ?? 0,
          room.draw_offered_at ?? null,
          room.id,
        ],
      );
    }
    return sql(`INSERT INTO pvp_rooms (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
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
      JSON.stringify(room.move_log ?? []),
      room.is_private ?? 0,
      room.variant ?? 'standard',
      JSON.stringify(room.pos_log ?? []),
      room.quiet_plies ?? 0,
      room.nocap_plies ?? 0,
      room.result_reason ?? null,
      room.white_seen ?? null,
      room.black_seen ?? null,
      room.white_draws ?? 0,
      room.black_draws ?? 0,
      room.draw_offered_at ?? null,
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

async function view(room, pid) {
  const live = tick(room);
  const side = sideOf(live, pid);
  const medals = await medalsForPids([live.white, live.black].filter(Boolean));
  const whiteElo = Number(live.white_elo ?? START_ELO) || START_ELO;
  const blackElo = Number(live.black_elo ?? START_ELO) || START_ELO;
  const done = live.status === 'finished' && Boolean(live.result);
  const scoreOf = (s) => (live.result === 'draw' ? 0.5 : live.result === s ? 1 : 0);
  const eloOfSide = (s) => {
    const mine = s === 'white' ? whiteElo : blackElo;
    if (!done) return mine;
    return eloAfter(mine, scoreOf(s));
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
    whiteMedal: live.white ? medals.get(String(live.white))?.medal ?? null : null,
    blackMedal: live.black ? medals.get(String(live.black))?.medal ?? null : null,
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
    isPrivate: Boolean(live.is_private),
    variant: live.variant ?? 'standard',
    quietPlies: Number(live.quiet_plies ?? 0) || 0,
    nocapPlies: Number(live.nocap_plies ?? 0) || 0,
    totalPieces: countPieces(live.fen),
    resultReason: live.result_reason ?? null,
    /** Raqib oxirgi marta qachon javob bergan (aloqa uzilishini ko'rsatish uchun). */
    oppSeen: side ? live[side === 'white' ? 'black_seen' : 'white_seen'] ?? null : null,
    /** Durang taklifi uchun qolgan vaqt (ms). */
    drawOfferLeft: live.draw_offered_by
      ? Math.max(0, DRAW_OFFER_MS - (Date.now() - (Date.parse(live.draw_offered_at ?? '') || Date.now())))
      : 0,
    /** Shu o'yinchining qolgan durang takliflari soni. */
    drawsLeft: side
      ? Math.max(0, MAX_DRAW_OFFERS - (Number(live[side === 'white' ? 'white_draws' : 'black_draws'] ?? 0) || 0))
      : 0,
  };
}

/** Yangi kutayotgan xona quradi. */
function newRoom(id, me, minutes, incMs, myElo, opts = {}) {
  const now = new Date().toISOString();
  const startFen = opts.startFen || START_FEN;
  return {
    id,
    fen: startFen,
    turn: 'white',
    moves: [],
    move_log: [],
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
    is_private: opts.isPrivate ? 1 : 0,
    variant: opts.variant || 'standard',
    pos_log: [startFen],
    quiet_plies: 0,
    nocap_plies: 0,
    result_reason: null,
    white_seen: now,
    black_seen: null,
    white_draws: 0,
    black_draws: 0,
    draw_offered_at: null,
  };
}

/** Reytingi yaqin kutayotgan xonani topadi. */
async function findWaiting(minutes, incMs, myElo, myPid, variant = 'standard') {
  let rooms = [];
  if (await db()) {
    const res = await sql(
      `SELECT ${COLS} FROM pvp_rooms WHERE status = 'waiting' AND is_private = 0 AND variant = ? AND minutes = ? AND inc_ms = ? ORDER BY created_at ASC LIMIT 30`,
      [variant, minutes, incMs],
    );
    if (!res.ok) return null;
    rooms = res.rows.map(fromRow);
  } else {
    rooms = [...mem.values()];
  }
  return pickWaiting(rooms, myElo, myPid, minutes, incMs, Date.now(), variant);
}

function roomCode() {
  // 6 xonali kod (do'st bilan o'ynash uchun).
  const n = Math.floor(Math.random() * 1000000);
  return String(n).padStart(6, '0');
}

/** Hozir raqib kutayotgan ochiq xonalar va jonli partiyalar soni. */
async function onlineInfo(myPid) {
  const cut = new Date(Date.now() - 20 * 60_000).toISOString();
  if (await db()) {
    const res = await sql(
      `SELECT id, white, white_name, white_elo, minutes, inc_ms, variant FROM pvp_rooms
       WHERE status = 'waiting' AND is_private = 0 AND white IS NOT NULL AND white <> ? AND created_at > ?
       ORDER BY created_at ASC LIMIT 20`,
      [myPid, cut],
    );
    const medals = await medalsForPids(res.ok ? res.rows.map((row) => row[1]) : []);
    const waiting = res.ok
      ? res.rows.map(([id, whitePid, name, elo, minutes, incMs, variant]) => ({
          id: String(id),
          name: name ?? 'O‘yinchi',
          medal: whitePid ? medals.get(String(whitePid))?.medal ?? null : null,
          elo: Number(elo) || START_ELO,
          minutes: Number(minutes) || 5,
          inc: Math.round(Number(incMs ?? 0) / 1000),
          variant: variant === 'idf' ? 'idf' : 'standard',
        }))
      : [];
    const liveRes = await sql(
      `SELECT COUNT(*) FROM pvp_rooms WHERE status = 'playing' AND is_private = 0 AND COALESCE(last_move_at, created_at) > ?`,
      [new Date(Date.now() - 30 * 60_000).toISOString()],
    );
    const live = liveRes.ok && liveRes.rows[0] ? Number(liveRes.rows[0][0]) || 0 : 0;
    return { waiting, live };
  }
  const rooms = [...mem.values()].filter(
    (room) =>
      room.status === 'waiting' &&
      !room.is_private &&
      room.white &&
      room.white !== myPid &&
      Date.parse(room.created_at) > Date.now() - 20 * 60_000,
  );
  const medals = await medalsForPids(rooms.slice(0, 20).map((room) => room.white));
  const waiting = rooms.slice(0, 20).map((room) => ({
    id: room.id,
    name: room.white_name ?? 'O‘yinchi',
    medal: room.white ? medals.get(String(room.white))?.medal ?? null : null,
    elo: Number(room.white_elo) || START_ELO,
    minutes: Number(room.minutes) || 5,
    inc: Math.round(Number(room.inc_ms ?? 0) / 1000),
    variant: room.variant === 'idf' ? 'idf' : 'standard',
  }));
  const live = [...mem.values()].filter((room) => room.status === 'playing' && !room.is_private).length;
  return { waiting, live };
}

/** Kutayotgan o‘yinchiga raqib topilgani haqida shaxsiy xabar yuboradi. */
async function notifyMatched(room, waitingPid) {
  const chatId = telegramIdOf(waitingPid);
  if (!chatId) return;
  try {
    const url = await startAppUrl(room.id);
    const inc = Math.round(Number(room.inc_ms ?? 0) / 1000);
    const text = [
      '🎯 <b>Raqib topildi!</b>',
      '',
      `⚔️ <b>${esc(room.white_name ?? 'Oq')}</b> — <b>${esc(room.black_name ?? 'Qora')}</b>`,
      `⏱ ${Number(room.minutes) || 5}+${inc}${room.variant === 'idf' ? ' · 🎲 Jerebyovka (IDF PRO)' : ''}`,
      '',
      'O‘yinga qaytish uchun tugmani bosing.',
    ].join('\n');
    await tgCall('sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: [[{ text: '🎮 O‘yinga qaytish', url }]] },
    });
  } catch {
    /* shaxsiy xabar yuborilmasa ham o‘yin boshlanadi */
  }
}

function cleanName(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .trim()
    .slice(0, 24);
}

function identify(body) {
  const player = tgPlayer(body.initData);
  if (player) return player;
  // Mehmon: faqat o'yin xonasi uchun belgi, profil va reyting emas.
  const guest = String(body.pid ?? '')
    .replace(/[^a-zA-Z0-9-]/g, '')
    .slice(0, 40);
  if (!guest) return null;
  return { pid: `guest:${guest}`, name: cleanName(body.name) || 'Mehmon', telegramId: null, userId: null };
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
    const isPrivate = Boolean(body.isPrivate);
    const variant = String(body.variant || 'standard') === 'idf' ? 'idf' : 'standard';
    let startFen = START_FEN;
    if (variant === 'idf') {
      const list = IDF_DEBUTS;
      startFen = list[Math.floor(Math.random() * list.length)] || START_FEN;
    }

    // Tez o'yin: avval reytingi yaqin raqib qidiriladi, keyin o'zimiz kutamiz.
    if (action === 'quick') {
      const found = await findWaiting(minutes, inc * 1000, myElo, me.pid, variant);
      if (found) {
        const startedAt = new Date().toISOString();
        const joined = {
          ...found,
          black: me.pid,
          black_name: me.name,
          black_elo: myElo,
          status: 'playing',
          turn_at: startedAt,
          white_seen: startedAt,
          black_seen: startedAt,
        };
        await saveRoom(joined);
        try {
          await completeQuickSearchAd(joined);
        } catch {
          /* e'lon yangilanmasa ham o'yin boshlanadi */
        }
        await notifyMatched(joined, found.white);
        return res.status(200).json({ ok: true, matched: true, room: await view(joined, me.pid) });
      }
    }

    let id = roomCode();
    for (let i = 0; i < 5; i++) {
      if (!(await loadRoom(id))) break;
      id = roomCode();
    }
    const room = newRoom(id, me, minutes, inc * 1000, myElo, { isPrivate, variant, startFen });
    await saveRoom(room);
    // Tez o'yin: raqib qidirilmoqda — barcha guruhlarga e'lon yuboramiz.
    if (action === 'quick' && !isPrivate && String(me.pid).startsWith('tg:')) {
      try {
        await announceQuickSearch(room);
      } catch {
        /* e'lon yuborilmasa ham qidiruv davom etadi */
      }
    }
    sweep();
    return res.status(200).json({ ok: true, matched: action === 'quick' ? false : undefined, room: await view(room, me.pid) });
  }

  // Arena: turnirdagi bo'sh raqibni topadi yoki o'zi navbatga turadi.
  if (action === 'arena') {
    const tournamentId = String(body.tournament ?? '').trim().slice(0, 60);
    const open = await arenaOpen(tournamentId);
    if (!open.ok) {
      return res.status(409).json({ ok: false, error: open.error, message: open.message });
    }
    if (!(await isArenaJoined(tournamentId, me.pid))) {
      return res.status(409).json({ ok: false, error: 'not-joined', message: 'Avval turnirga qo‘shiling.' });
    }

    const waitingId = await findArenaRoom(tournamentId, me.pid);
    if (waitingId) {
      const waiting = await loadRoom(waitingId);
      if (waiting && waiting.status === 'waiting' && !waiting.black && waiting.white !== me.pid) {
        waiting.black = me.pid;
        waiting.black_name = me.name;
        waiting.black_elo = await ratingOf(me.pid);
        waiting.status = 'playing';
        waiting.turn_at = new Date().toISOString();
        waiting.white_seen = waiting.turn_at;
        waiting.black_seen = waiting.turn_at;
        await saveRoom(waiting);
        try {
          await completeQuickSearchAd(waiting);
        } catch {
          /* e'lon yangilanmasa ham o'yin boshlanadi */
        }
        return res.status(200).json({ ok: true, matched: true, room: await view(waiting, me.pid) });
      }
    }

    let id = roomCode();
    for (let i = 0; i < 5; i += 1) {
      if (!(await loadRoom(id))) break;
      id = roomCode();
    }
    const myElo = await ratingOf(me.pid);
    const room = newRoom(id, me, 3, 2000, myElo, { isPrivate: true });
    await saveRoom(room);
    await createArenaRoom(room.id, tournamentId);
    // Turnir o'yini uchun raqib qidirilmoqda — barcha guruhlarga e'lon yuboramiz.
    if (String(me.pid).startsWith('tg:')) {
      try {
        await announceQuickSearch(room);
      } catch {
        /* e'lon yuborilmasa ham qidiruv davom etadi */
      }
    }
    return res.status(200).json({ ok: true, matched: false, room: await view(room, me.pid) });
  }

  if (action === 'rating') {
    const elo = await ratingOf(me.pid);
    return res.status(200).json({ ok: true, elo });
  }

  if (action === 'online') {
    const info = await onlineInfo(me.pid);
    return res.status(200).json({ ok: true, ...info });
  }

  if (action === 'history') {
    return res.status(200).json({ ok: true, games: await listHistory(me.pid) });
  }

  if (action === 'history-game') {
    const id = String(body.id ?? '').toUpperCase().slice(0, 8);
    const game = await loadHistory(id, me.pid);
    if (!game) return res.status(404).json({ ok: false, error: 'not-found', message: 'O‘yin topilmadi.' });
    return res.status(200).json({ ok: true, game });
  }

  const id = String(body.room ?? '').toUpperCase().slice(0, 8);
  const room = await loadRoom(id);
  if (!room) return res.status(404).json({ ok: false, error: 'not-found', message: 'Xona topilmadi.' });

  if (action === 'join') {
    if (room.black === me.pid || room.white === me.pid) {
      return res.status(200).json({ ok: true, room: await view(room, me.pid) });
    }
    // Bo‘sh o‘rindiq bo‘lsa, o‘sha yerga o‘tiramiz (chaqiruvda oq yoki qora bo‘sh bo‘ladi).
    if (room.status === 'waiting' && (!room.black || !room.white)) {
      const startedAt = new Date().toISOString();
      const waitingPid = !room.black ? room.white : room.black;
      if (!room.black) {
        room.black = me.pid;
        room.black_name = me.name;
        room.black_elo = await ratingOf(me.pid);
      } else {
        room.white = me.pid;
        room.white_name = me.name;
        room.white_elo = await ratingOf(me.pid);
      }
      room.status = 'playing';
      room.turn_at = startedAt;
      room.white_seen = startedAt;
      room.black_seen = startedAt;
      await saveRoom(room);
      try {
        await completeQuickSearchAd(room);
      } catch {
        /* e'lon yangilanmasa ham o'yin boshlanadi */
      }
      if (waitingPid && waitingPid !== me.pid) await notifyMatched(room, waitingPid);
      return res.status(200).json({ ok: true, room: await view(room, me.pid) });
    }
    return res.status(409).json({ ok: false, error: 'full', message: 'Xona to‘la.' });
  }

  const side = sideOf(room, me.pid);
  if (!side) return res.status(403).json({ ok: false, error: 'not-player', message: 'Bu xonada siz yo‘qsiz.' });

  if (action === 'state') {
    let live = tick(room);
    const seenKey = side === 'white' ? 'white_seen' : 'black_seen';
    const oppKey = side === 'white' ? 'black_seen' : 'white_seen';

    // AFK: raqib 35 sekunddan ko'p javob bermasa — texnik mag'lubiyat.
    if (live.status === 'playing') {
      const oppAt = Date.parse(live[oppKey] ?? '') || 0;
      if (oppAt && Date.now() - oppAt > AFK_MS) {
        const done = await finishRoom(
          { ...live, status: 'finished', result: side, result_reason: 'afk' },
          side,
          'afk',
        );
        return res.status(200).json({ ok: true, room: await view(done, me.pid) });
      }
    }

    // Durang taklifi 15 sekunddan keyin o'zi bekor bo'ladi.
    if (live.status === 'playing' && live.draw_offered_by) {
      const askedAt = Date.parse(live.draw_offered_at ?? '') || 0;
      if (!askedAt || Date.now() - askedAt > DRAW_OFFER_MS) {
        live = { ...live, draw_offered_by: null, draw_offered_at: null };
        await saveRoom(live);
      }
    }

    // Yurish qolmagan holat qolib ketmasin: darhol yakunlaymiz.
    if (live.status === 'playing' && !sideHasMove(live.fen)) {
      const done = await finishRoom(
        { ...live, status: 'finished', result: other(live.turn), result_reason: 'nomoves' },
        other(live.turn),
        'nomoves',
      );
      return res.status(200).json({ ok: true, room: await view(done, me.pid) });
    }
    // «Men shu yerdaman» belgisi: har so'rovda emas, 10 sekundda bir marta.
    if (live.status === 'playing' && Date.now() - (Date.parse(live[seenKey] ?? '') || 0) > SEEN_EVERY_MS) {
      live = { ...live, [seenKey]: new Date().toISOString() };
      await saveRoom(live);
    }

    // Soatni har so'rovda bazaga yozmaymiz: parallel so'rov eski yurishni
    // ustiga yozib yuborishi mumkin. Faqat vaqt tugab o'yin yakunlanganda yozamiz.
    const lost = live.status === 'finished' && !live.rated;
    if (live.status !== room.status || lost) {
      const settled = live.status === 'finished' ? await finishRoom(live, live.result, 'time') : live;
      await saveRoom(settled);
      return res.status(200).json({ ok: true, room: await view(settled, me.pid) });
    }
    return res.status(200).json({ ok: true, room: await view(live, me.pid) });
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
      const dead = await finishRoom({ ...room, [key]: 0 }, other(side), 'time');
      return res.status(200).json({ ok: true, room: await view(dead, me.pid) });
    }

    const uci = String(body.uci ?? '').slice(0, 40);
    const detail = moveDetail(body.move, uci);
    const now = new Date().toISOString();
    const captured = Array.isArray(detail?.captured) ? detail.captured : [];
    const fromKing = Boolean(detail?.fromKing);
    let quietPlies = Number(room.quiet_plies ?? 0);
    if (captured.length > 0) quietPlies = 0;
    else if (fromKing) quietPlies += 1;
    else quietPlies = 0;
    let nocapPlies = Number(room.nocap_plies ?? 0);
    if (captured.length > 0) nocapPlies = 0;
    else nocapPlies += 1;
    const posLog = [...(room.pos_log ?? []), fen].slice(0, 400);
    // Durrang shartlari.
    const counts = {};
    for (const f of posLog) counts[f] = (counts[f] ?? 0) + 1;
    const repDraw = (counts[fen] ?? 0) >= 3;
    const kingDraw = quietPlies >= 30;
    const totalPieces = countPieces(fen);
    const endgameDraw = totalPieces <= 3 && nocapPlies >= 10;
    const isDraw = repDraw || kingDraw || endgameDraw;
    const drawReason = repDraw ? 'repetition' : kingDraw ? 'fifteen' : 'endgame';

    const next = {
      ...room,
      fen,
      [key]: left + room.inc_ms,
      turn: other(side),
      turn_at: now,
      last_move_at: now,
      draw_offered_by: null,
      moves: [...room.moves, uci].slice(0, 400),
      move_log: [...(room.move_log ?? []), ...(detail ? [detail] : [])].slice(0, 400),
      pos_log: posLog,
      quiet_plies: quietPlies,
      nocap_plies: nocapPlies,
    };
    // Raqibda yurish qolmadi (dona yo'q yoki hammasi bloklangan): navbatni
    // raqibga o'tkazib kutmaymiz — shu yerda o'yin tugaydi va yurgan yutadi.
    if (!sideHasMove(fen)) {
      const done = await finishRoom(
        { ...next, status: 'finished', result: side, result_reason: 'nomoves' },
        side,
        'nomoves',
      );
      return res.status(200).json({ ok: true, room: await view(done, me.pid) });
    }
    if (isDraw) {
      const done = await finishRoom({ ...next, status: 'finished', result: 'draw', result_reason: drawReason }, 'draw', drawReason);
      return res.status(200).json({ ok: true, room: await view(done, me.pid) });
    }
    await saveRoom(next);
    return res.status(200).json({ ok: true, room: await view(next, me.pid) });
  }

  if (action === 'draw') {
    if (room.status !== 'playing') {
      return res.status(409).json({ ok: false, error: 'not-playing', message: 'O‘yin boshlanmagan.' });
    }
    if (room.draw_offered_by && room.draw_offered_by !== me.pid) {
      return res.status(409).json({ ok: false, error: 'pending', message: 'Raqib allaqachon taklif yuborgan.' });
    }
    if (room.draw_offered_by === me.pid) return res.status(200).json({ ok: true, room: await view(room, me.pid) });
    // Bir partiyada ko'pi bilan 2 marta taklif qilinadi.
    const countKey = side === 'white' ? 'white_draws' : 'black_draws';
    const used = Number(room[countKey] ?? 0) || 0;
    if (used >= MAX_DRAW_OFFERS) {
      return res.status(409).json({
        ok: false,
        error: 'limit',
        message: 'Bu partiyada durang taklifi limiti tugadi (2 marta).',
      });
    }
    const asked = {
      ...room,
      draw_offered_by: me.pid,
      draw_offered_at: new Date().toISOString(),
      [countKey]: used + 1,
    };
    await saveRoom(asked);
    return res.status(200).json({ ok: true, room: await view(asked, me.pid) });
  }

  if (action === 'draw-accept') {
    if (room.status !== 'playing' || !room.draw_offered_by || room.draw_offered_by === me.pid) {
      return res.status(409).json({ ok: false, error: 'no-offer', message: 'Durrang taklifi yo‘q.' });
    }
    const done = await finishRoom(room, 'draw', 'draw');
    return res.status(200).json({ ok: true, room: await view(done, me.pid) });
  }

  if (action === 'draw-decline') {
    const cleared = { ...room, draw_offered_by: null, draw_offered_at: null };
    await saveRoom(cleared);
    return res.status(200).json({ ok: true, room: await view(cleared, me.pid) });
  }

  if (action === 'resign') {
    const done = await finishRoom(room, other(side), 'resign');
    return res.status(200).json({ ok: true, room: await view(done, me.pid) });
  }

  if (action === 'leave') {
    if (room.status === 'waiting' && room.white === me.pid) {
      await removeRoom(room.id);
      try {
        await cancelQuickSearchAd(room);
      } catch {
        /* e'lon o'chmasa ham xona o'chiriladi */
      }
      return res.status(200).json({ ok: true });
    }
    const opponent = sideOf(room, room.white === me.pid ? room.black : room.white);
    if (opponent && room.status === 'playing') {
      await finishRoom(room, opponent, 'leave');
      return res.status(200).json({ ok: true });
    }
    return res.status(200).json({ ok: true });
  }

  return res.status(400).json({ ok: false, error: 'action' });
}

const HISTORY_COLS =
  'id, white_id, white_name, black_id, black_name, winner, result_reason, time_control, played_at';

/** Tarix qatorini mijozga o'ng'ay ko'rinishga keltiradi. */
function viewHistory(row, pid) {
  const [id, whiteId, whiteName, blackId, blackName, winner, reason, timeControl, playedAt] = row;
  const you = whiteId === pid ? 'white' : blackId === pid ? 'black' : null;
  const result = winner === 'draw' ? 'draw' : winner === you ? 'win' : 'loss';
  return {
    id,
    white: whiteName ?? 'Oq',
    black: blackName ?? 'Qora',
    whiteId: whiteId ?? null,
    blackId: blackId ?? null,
    winner: winner ?? 'draw',
    you,
    result,
    reason: reason ?? 'finish',
    timeControl: timeControl ?? '5+0',
    playedAt: playedAt ?? '',
  };
}

/** O'yinchining oxirgi 50 ta PVP o'yini (yurishlarsiz). */
async function listHistory(pid) {
  if (await db()) {
    const res = await sql(
      `SELECT ${HISTORY_COLS} FROM game_history WHERE white_id = ? OR black_id = ? ORDER BY played_at DESC LIMIT 50`,
      [pid, pid],
    );
    return res.ok ? res.rows.map((row) => viewHistory(row, pid)) : [];
  }
  return [...memHistory.values()]
    .filter((g) => g.white === pid || g.black === pid)
    .sort((a, b) => String(b.playedAt).localeCompare(String(a.playedAt)))
    .map((g) =>
      viewHistory(
        [g.id, g.white, g.whiteName, g.black, g.blackName, g.winner, g.reason, g.timeControl, g.playedAt],
        pid,
      ),
    );
}

/** Bitta o'yin yurishlari bilan (faqat egasi ko'radi). */
async function loadHistory(id, pid) {
  if (!id) return null;
  if (await db()) {
    const res = await sql(
      `SELECT ${HISTORY_COLS}, moves_json FROM game_history WHERE id = ? AND (white_id = ? OR black_id = ?)`,
      [id, pid, pid],
    );
    if (!res.ok || !res.rows[0]) return null;
    const row = res.rows[0];
    return { ...viewHistory(row.slice(0, 9), pid), moves: safeLog(row[9]) };
  }
  const game = memHistory.get(id);
  if (!game || (game.white !== pid && game.black !== pid)) return null;
  return {
    ...viewHistory(
      [
        game.id,
        game.white,
        game.whiteName,
        game.black,
        game.blackName,
        game.winner,
        game.reason,
        game.timeControl,
        game.playedAt,
      ],
      pid,
    ),
    moves: game.moves,
  };
}

/** Eski xonalarni tozalaydi (xotira to'lib ketmasin). */
function sweep() {
  const now = Date.now();
  for (const [id, room] of mem) {
    if (now - Date.parse(room.created_at) > ROOM_TTL) mem.delete(id);
  }
}

/* --- Shashka TV (tomoshabin rejimi) -------------------------------------- */

/** Jonli ommaviy partiyalar: eng yuqori ELO juftligi birinchi turadi. */
export async function liveRooms(limit = 20) {
  const take = Math.max(1, Math.min(50, Number(limit) || 20));
  const rowToGame = ([id, whiteName, blackName, whiteElo, blackElo, minutes, incMs, fen, turn, moves, lastMoveAt]) => ({
    id: String(id),
    white: whiteName ?? 'Oq',
    black: blackName ?? 'Qora',
    whiteElo: Number(whiteElo) || START_ELO,
    blackElo: Number(blackElo) || START_ELO,
    minutes: Number(minutes) || 5,
    inc: Math.round(Number(incMs ?? 0) / 1000),
    fen: String(fen ?? START_FEN),
    turn: turn === 'black' ? 'black' : 'white',
    moveCount: safeMoves(moves).length,
    lastMoveAt: lastMoveAt ?? null,
  });
  // Tashlab ketilgan (zombi) xonalar ko'rinmasin: 90 daqiqa harakatsiz.
  const since = new Date(Date.now() - 90 * 60_000).toISOString();
  if (await db()) {
    // Ommaviy xonalar va Arena (turnir) xonalari — Arena xonalari is_private = 1
    // bo‘ladi (tez o‘yin qidiruviga tushmasin), lekin TV’da ko‘rinishi kerak.
    const res = await sql(
      `SELECT id, white_name, black_name, white_elo, black_elo, minutes, inc_ms, fen, turn, moves, last_move_at
       FROM pvp_rooms
       WHERE status = 'playing'
         AND (is_private = 0 OR id IN (SELECT room_id FROM tournament_rooms))
         AND COALESCE(last_move_at, created_at) > ?
       ORDER BY (COALESCE(white_elo, ${START_ELO}) + COALESCE(black_elo, ${START_ELO})) DESC
       LIMIT ${take}`,
      [since],
    );
    if (res.ok) return res.rows.map(rowToGame);
    // `tournament_rooms` jadvali hali yaratilmagan bo‘lsa — faqat ommaviy xonalar.
    const fallback = await sql(
      `SELECT id, white_name, black_name, white_elo, black_elo, minutes, inc_ms, fen, turn, moves, last_move_at
       FROM pvp_rooms
       WHERE status = 'playing' AND is_private = 0 AND COALESCE(last_move_at, created_at) > ?
       ORDER BY (COALESCE(white_elo, ${START_ELO}) + COALESCE(black_elo, ${START_ELO})) DESC
       LIMIT ${take}`,
      [since],
    );
    return fallback.ok ? fallback.rows.map(rowToGame) : [];
  }
  return [...mem.values()]
    .filter(
      (room) =>
        room.status === 'playing' &&
        !room.is_private &&
        Date.parse(room.last_move_at ?? room.created_at) > Date.now() - 90 * 60_000,
    )
    .sort(
      (a, b) =>
        Number(b.white_elo ?? START_ELO) +
        Number(b.black_elo ?? START_ELO) -
        (Number(a.white_elo ?? START_ELO) + Number(a.black_elo ?? START_ELO)),
    )
    .slice(0, take)
    .map((room) =>
      rowToGame([
        room.id,
        room.white_name,
        room.black_name,
        room.white_elo,
        room.black_elo,
        room.minutes,
        room.inc_ms,
        room.fen,
        room.turn,
        JSON.stringify(room.moves ?? []),
        room.last_move_at,
      ]),
    );
}

/** Bitta xona tomoshabin uchun (yurishlar, soat, oxirgi yurish). */
export async function spectatorView(id) {
  const room = await loadRoom(String(id ?? '').toUpperCase().slice(0, 8));
  if (!room) return null;
  const live = tick(room);
  const log = live.move_log ?? [];
  const last = log.length ? log[log.length - 1] : null;
  return {
    id: live.id,
    fen: live.fen,
    turn: live.turn,
    moveCount: (live.moves ?? []).length,
    white: live.white_name ?? 'Oq',
    black: live.black_name ?? 'Qora',
    whiteElo: Number(live.white_elo) || START_ELO,
    blackElo: Number(live.black_elo) || START_ELO,
    minutes: Number(live.minutes) || 5,
    inc: Math.round(Number(live.inc_ms ?? 0) / 1000),
    whiteLeft: live.white_ms,
    blackLeft: live.black_ms,
    turnAt: live.turn_at,
    status: live.status,
    result: live.result ?? null,
    lastMove: last
      ? { from: last.from, to: last.to, path: last.path, captured: last.captured }
      : null,
    isPrivate: Boolean(live.is_private),
    serverNow: Date.now(),
  };
}

/* --- Guruh bot uchun yordamchi funksiyalar -------------------------------- */

/** Telegram id → o'yinchi belgisi. */
const tgPid = (userId) => `tg:${userId}`;

/** Guruhda /play: chaqiruvchi uchun yangi xona (oq tomon). */
export async function createChallengeRoom({ userId, name, minutes = 5, inc = 3, side = 'white' }) {
  const pid = tgPid(userId);
  const myElo = await ratingOf(pid);
  let id = roomCode();
  for (let i = 0; i < 6; i += 1) {
    if (!(await loadRoom(id))) break;
    id = roomCode();
  }
  const room = newRoom(
    id,
    { pid, name: cleanName(name) || 'Chaqiruvchi' },
    Math.max(1, Math.min(60, Number(minutes) || 5)),
    (Math.max(0, Math.min(60, Number(inc) || 0))) * 1000,
    myElo,
    { isPrivate: true },
  );
  // Chaqiruvchi qora dona bilan o‘ynasa, oq o‘rindiq raqib uchun bo‘sh qoladi.
  if (side === 'black') {
    const now = new Date().toISOString();
    room.black = room.white;
    room.black_name = room.white_name;
    room.black_elo = room.white_elo;
    room.white = null;
    room.white_name = null;
    room.white_elo = START_ELO;
    room.white_seen = now;
    room.black_seen = now;
  }
  await saveRoom(room);
  return { id: room.id, white: room.white_name, black: room.black_name, side: side === 'black' ? 'black' : 'white' };
}

/** Guruhdagi chaqiruvni qabul qilish (qabul qiluvchi — qora tomon). */
export async function acceptChallengeRoom({ roomId, userId, name }) {
  const room = await loadRoom(String(roomId ?? '').toUpperCase().slice(0, 8));
  if (!room) return { error: 'not-found', message: 'Jang topilmadi yoki muddati tugagan.' };
  const pid = tgPid(userId);
  if (room.white === pid || room.black === pid) return { ok: true, room: await view(room, pid) };
  if (room.status !== 'waiting' || (!room.black && !room.white)) {
    return { error: 'full', message: 'Bu jangni boshqa o‘yinchi allaqachon qabul qilgan.' };
  }
  const startedAt = new Date().toISOString();
  if (!room.black) {
    room.black = pid;
    room.black_name = cleanName(name) || 'Raqib';
    room.black_elo = await ratingOf(pid);
  } else {
    room.white = pid;
    room.white_name = cleanName(name) || 'Raqib';
    room.white_elo = await ratingOf(pid);
  }
  room.status = 'playing';
  room.turn_at = startedAt;
  room.white_seen = startedAt;
  room.black_seen = startedAt;
  await saveRoom(room);
  return { ok: true, room: await view(room, pid) };
}

/** Bitta o'yinchining reyting qatori. */
async function ratingRow(pid) {
  const empty = { elo: START_ELO, games: 0, wins: 0, losses: 0, draws: 0 };
  if (await db()) {
    const tid = telegramIdOf(pid);
    const res = tid
      ? await sql('SELECT elo, games, wins, losses, draws FROM pvp_ratings WHERE telegram_id = ?', [tid])
      : await sql('SELECT elo, games, wins, losses, draws FROM pvp_ratings WHERE pid = ?', [pid]);
    if (!res.ok || !res.rows[0]) return empty;
    const [elo, games, wins, losses, draws] = res.rows[0];
    return {
      elo: Number(elo) || START_ELO,
      games: Number(games) || 0,
      wins: Number(wins) || 0,
      losses: Number(losses) || 0,
      draws: Number(draws) || 0,
    };
  }
  const row = memRatings.get(pid);
  return row ? { ...empty, ...row } : empty;
}

/** /stat uchun: reyting, partiyalar, g'alabalar. */
export async function playerStats(userId) {
  const pid = tgPid(userId);
  return { pid, ...(await ratingRow(pid)) };
}

/** Masala yechgani uchun reyting qo'shadi (partiya soni o'zgarmaydi). */
export async function addElo(userId, delta) {
  const pid = tgPid(userId);
  const row = await ratingRow(pid);
  const elo = Math.max(100, Math.round(row.elo + (Number(delta) || 0)));
  if (await db()) {
    await sql(
      `INSERT INTO pvp_ratings (pid, telegram_id, elo, games, wins, losses, draws, updated_at)
       VALUES (?, ?, ?, 0, 0, 0, 0, ?)
       ON CONFLICT(telegram_id) DO UPDATE SET
         pid = excluded.pid,
         telegram_id = excluded.telegram_id,
         elo = excluded.elo,
         updated_at = excluded.updated_at`,
      [pid, telegramIdOf(pid), elo, new Date().toISOString()],
    );
    return elo;
  }
  memRatings.set(pid, { ...row, elo });
  return elo;
}

/** Bir necha foydalanuvchining reytingi (guruh Top-10 uchun). */
export async function ratingsFor(userIds) {
  const pids = [...new Set((userIds ?? []).map((id) => tgPid(id)))].filter((p) => p !== 'tg:undefined' && p !== 'tg:null');
  const out = new Map();
  if (!pids.length) return out;
  const limited = pids.slice(0, 300);
  if (await db()) {
    const marks = limited.map(() => '?').join(', ');
    const res = await sql(`SELECT pid, elo, games, wins, losses, draws FROM pvp_ratings WHERE pid IN (${marks})`, limited);
    if (res.ok) {
      for (const [pid, elo, games, wins, losses, draws] of res.rows) {
        out.set(String(pid), {
          elo: Number(elo) || START_ELO,
          games: Number(games) || 0,
          wins: Number(wins) || 0,
          losses: Number(losses) || 0,
          draws: Number(draws) || 0,
        });
      }
    }
    return out;
  }
  for (const pid of limited) {
    const row = memRatings.get(pid);
    if (row) out.set(pid, { games: 0, wins: 0, losses: 0, draws: 0, ...row });
  }
  return out;
}

/** Shaxsiy chatdagi /top: butun Telegram bo'yicha eng kuchli o'yinchilar. */
export async function globalTop(limit = 10) {
  const take = Math.max(1, Math.min(50, Number(limit) || 10));
  const view$ = ([pid, elo, games, wins, losses, draws]) => ({
    userId: String(pid).replace(/^tg:/, ''),
    elo: Number(elo) || START_ELO,
    games: Number(games) || 0,
    wins: Number(wins) || 0,
    losses: Number(losses) || 0,
    draws: Number(draws) || 0,
  });
  if (await db()) {
    const res = await sql(
      `SELECT pid, elo, games, wins, losses, draws FROM pvp_ratings
       WHERE pid LIKE 'tg:%' AND games > 0 GROUP BY telegram_id ORDER BY elo DESC LIMIT ${take}`,
    );
    return res.ok ? res.rows.map(view$) : [];
  }
  return [...memRatings.entries()]
    .filter(([pid, row]) => pid.startsWith('tg:') && (row.games ?? 0) > 0)
    .sort((a, b) => (b[1].elo ?? 0) - (a[1].elo ?? 0))
    .slice(0, take)
    .map(([pid, row]) => view$([pid, row.elo, row.games, row.wins, row.losses, row.draws]));
}
