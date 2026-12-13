/**
 * Shashka TV — jonli partiyalarni tomosha qilish (spectator rejimi).
 *
 * POST /api/tv  { action, pid?, initData?, room?, emoji?, since? }
 *
 *   action: "list"  -> { ok, games: [{ ...xona, viewers }] }
 *   action: "watch" { room, since } -> { ok, room, viewers, reactions, now }
 *   action: "react" { room, emoji } -> { ok }
 *
 * Xona ma'lumoti `api/pvp.js` dan olinadi (u yerda xonalar saqlanadi).
 * Reaksiyalar va tomoshabinlar soni shu jadvalda turadi:
 *   tv_viewers   (room_id, pid, seen_at)      — oxirgi 90 sekundda ko'rganlar
 *   tv_reactions (id, room_id, emoji, at_ms)  — taxta ustida uchib chiqadi
 *
 * Vercel'da WebSocket yo'q, shuning uchun mijoz 1.5 sekundda bir marta
 * `watch` so'rovini yuboradi — yurish va reaksiyalar shu yo'l bilan keladi.
 */
import { clientIp, rateLimit, readJson, sql, storeReady } from './_store.js';
import { verifyInitData } from './_tg.js';
import { liveRooms, spectatorView } from './_pvp.js';

/** Taxta ustida chiqadigan reaksiyalar. */
const EMOJIS = ['🔥', '👏', '😱', '😂'];
/** Tomoshabin shu vaqt ichida ko'rsa "jonli" hisoblanadi. */
const VIEWER_TTL = 90_000;
/** Eski reaksiyalar shuncha vaqtdan keyin o'chiriladi. */
const REACTION_TTL = 15 * 60_000;

let schemaDone = false;
const memViewers = new Map(); // roomId -> Map(pid -> seenAt)
const memReactions = new Map(); // roomId -> [{ emoji, at }]

async function db() {
  if (!storeReady()) return false;
  if (schemaDone) return true;
  const viewers = await sql(
    `CREATE TABLE IF NOT EXISTS tv_viewers (
       room_id TEXT NOT NULL,
       pid TEXT NOT NULL,
       seen_at INTEGER NOT NULL,
       PRIMARY KEY (room_id, pid)
     )`,
  );
  const reactions = await sql(
    `CREATE TABLE IF NOT EXISTS tv_reactions (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       room_id TEXT NOT NULL,
       emoji TEXT NOT NULL,
       pid TEXT,
       at_ms INTEGER NOT NULL
     )`,
  );
  schemaDone = viewers.ok && reactions.ok;
  return schemaDone;
}

function cleanName(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

/** Kim tomosha qilyapti: Telegram ichida `initData`, brauzerda `pid`. */
function identify(body, req) {
  const verified = body.initData ? verifyInitData(String(body.initData)) : null;
  if (verified?.user?.id) {
    const name =
      cleanName([verified.user.first_name, verified.user.last_name].filter(Boolean).join(' ')) ||
      (verified.user.username ? `@${verified.user.username}` : 'Tomoshabin');
    return { pid: `tg:${verified.user.id}`, name };
  }
  const pid = String(body.pid ?? '')
    .replace(/[^a-zA-Z0-9-]/g, '')
    .slice(0, 40);
  if (pid) return { pid: `dev:${pid}`, name: cleanName(body.name) || 'Tomoshabin' };
  return { pid: `ip:${clientIp(req)}`, name: 'Tomoshabin' };
}

/* --- Tomoshabinlar -------------------------------------------------------- */

async function touchViewer(roomId, pid) {
  const now = Date.now();
  if (await db()) {
    const res = await sql(
      `INSERT INTO tv_viewers (room_id, pid, seen_at) VALUES (?, ?, ?)
       ON CONFLICT(room_id, pid) DO UPDATE SET seen_at = excluded.seen_at`,
      [roomId, pid, now],
    );
    if (res.ok) return;
  }
  const list = memViewers.get(roomId) ?? new Map();
  list.set(pid, now);
  for (const [key, at] of list) {
    if (now - at > VIEWER_TTL) list.delete(key);
  }
  memViewers.set(roomId, list);
}

async function viewerCount(roomId) {
  const cutoff = Date.now() - VIEWER_TTL;
  if (await db()) {
    const res = await sql('SELECT COUNT(*) FROM tv_viewers WHERE room_id = ? AND seen_at > ?', [
      roomId,
      cutoff,
    ]);
    if (res.ok) return Number(res.rows[0]?.[0]) || 0;
  }
  const list = memViewers.get(roomId);
  if (!list) return 0;
  let count = 0;
  for (const at of list.values()) if (at > cutoff) count += 1;
  return count;
}

/** Ro'yxat uchun: bir necha xonaning tomoshabin soni. */
async function viewersFor(roomIds) {
  const out = new Map();
  if (!roomIds.length) return out;
  const cutoff = Date.now() - VIEWER_TTL;
  if (await db()) {
    const marks = roomIds.map(() => '?').join(', ');
    const res = await sql(
      `SELECT room_id, COUNT(*) FROM tv_viewers WHERE seen_at > ? AND room_id IN (${marks}) GROUP BY room_id`,
      [cutoff, ...roomIds],
    );
    if (res.ok) {
      for (const [id, count] of res.rows) out.set(String(id), Number(count) || 0);
      return out;
    }
  }
  for (const id of roomIds) {
    const list = memViewers.get(id);
    if (!list) continue;
    let count = 0;
    for (const at of list.values()) if (at > cutoff) count += 1;
    out.set(id, count);
  }
  return out;
}

/* --- Reaksiyalar ---------------------------------------------------------- */

async function addReaction(roomId, pid, raw) {
  const emoji = EMOJIS.includes(String(raw ?? '')) ? String(raw) : null;
  if (!emoji) return false;
  const now = Date.now();
  if (await db()) {
    const res = await sql('INSERT INTO tv_reactions (room_id, emoji, pid, at_ms) VALUES (?, ?, ?, ?)', [
      roomId,
      emoji,
      pid,
      now,
    ]);
    if (res.ok) return true;
  }
  const list = memReactions.get(roomId) ?? [];
  list.push({ emoji, at: now });
  memReactions.set(roomId, list.slice(-120));
  return true;
}

async function reactionsSince(roomId, since) {
  const after = Number.isFinite(Number(since)) ? Number(since) : 0;
  if (await db()) {
    const res = await sql(
      'SELECT emoji, at_ms FROM tv_reactions WHERE room_id = ? AND at_ms > ? ORDER BY at_ms ASC LIMIT 40',
      [roomId, after],
    );
    if (res.ok) return res.rows.map(([emoji, at]) => ({ emoji: String(emoji), at: Number(at) }));
  }
  return (memReactions.get(roomId) ?? []).filter((row) => row.at > after).slice(0, 40);
}

async function pruneReactions() {
  if (!(await db())) return;
  await sql('DELETE FROM tv_reactions WHERE at_ms < ?', [Date.now() - REACTION_TTL]);
  await sql('DELETE FROM tv_viewers WHERE seen_at < ?', [Date.now() - VIEWER_TTL]);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method' });
  }

  const body = readJson(req, 2000);
  if (!body) return res.status(400).json({ ok: false, error: 'bad-json' });

  const me = identify(body, req);
  const action = String(body.action ?? 'list').trim();

  const limit = action === 'watch' ? 6000 : action === 'react' ? 200 : 600;
  if (!rateLimit(`tv:${me.pid}:${action}`, limit, 60 * 60 * 1000)) {
    return res.status(429).json({ ok: false, error: 'busy', message: 'Juda ko‘p so‘rov.' });
  }

  if (action === 'list') {
    const games = await liveRooms(20);
    const counts = await viewersFor(games.map((game) => game.id));
    await pruneReactions().catch(() => {});
    return res.status(200).json({
      ok: true,
      games: games.map((game) => ({ ...game, viewers: counts.get(game.id) ?? 0 })),
    });
  }

  if (action === 'watch') {
    const id = String(body.room ?? '').toUpperCase().slice(0, 8);
    const room = await spectatorView(id);
    if (!room) {
      return res.status(404).json({ ok: false, error: 'not-found', message: 'Partiya topilmadi yoki tugagan.' });
    }
    await touchViewer(room.id, me.pid);
    return res.status(200).json({
      ok: true,
      room,
      viewers: await viewerCount(room.id),
      reactions: await reactionsSince(room.id, body.since),
      now: Date.now(),
    });
  }

  if (action === 'react') {
    const id = String(body.room ?? '').toUpperCase().slice(0, 8);
    if (!id) return res.status(400).json({ ok: false, error: 'room' });
    const ok = await addReaction(id, me.pid, body.emoji);
    return res.status(200).json({ ok });
  }

  return res.status(400).json({ ok: false, error: 'action' });
}
