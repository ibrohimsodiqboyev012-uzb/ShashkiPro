/**
 * Guruh bot ma'lumotlari: guruhlar, o'yinchilar, kunlik masalalar va javoblar.
 *
 * Baza: Turso (`TURSO_*`). Baza bo'lmasa ma'lumot xotirada saqlanadi — o'sha
 * server nusxasi ishlaguncha. Kunlik masalalar ro'yxati `api/_puzzles.js` da.
 */
import { nextElo } from './_elo.js';
import { PUZZLE_POLLS } from './_puzzlepoll.js';
import { ensureSchema, sql, storeReady } from './_store.js';
import { tgBotUsername, tgCall } from './_tg.js';
import { PUZZLES } from './_puzzles.js';

/** Toshkent vaqti UTC+5. */
export const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;

/** Toshkent sanasi `YYYY-MM-DD`. */
export function tashkentDate(now = Date.now()) {
  return new Date(now + TASHKENT_OFFSET_MS).toISOString().slice(0, 10);
}

/** HTML matnda xavfli belgilarni yashirish. */
export function esc(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** ELO bo'yicha unvon. */
export function titleOf(elo) {
  const value = Number(elo) || 1000;
  if (value >= 1800) return 'Grossmeyster';
  if (value >= 1500) return 'Usta';
  if (value >= 1200) return 'Razryadchi';
  return 'Havaskor';
}

const mem = {
  groups: new Map(),
  players: new Map(),
  users: new Map(),
  challenges: new Map(),
  answers: new Map(),
  daily: new Map(),
  polls: new Map(),
  reminders: new Map(),
  seekAds: new Map(),
};

let schemaDone = false;

async function db() {
  if (!storeReady()) return false;
  if (schemaDone) return true;
  await ensureSchema();
  const groups = await sql(
    `CREATE TABLE IF NOT EXISTS tg_groups (
       chat_id TEXT PRIMARY KEY,
       title TEXT,
       kind TEXT,
       active INTEGER NOT NULL DEFAULT 1,
       added_at TEXT,
       updated_at TEXT
     )`,
  );
  const players = await sql(
    `CREATE TABLE IF NOT EXISTS tg_group_players (
       chat_id TEXT NOT NULL,
       user_id TEXT NOT NULL,
       name TEXT,
       username TEXT,
       last_seen TEXT,
       PRIMARY KEY (chat_id, user_id)
     )`,
  );
  const users = await sql(
    `CREATE TABLE IF NOT EXISTS tg_users (
       user_id TEXT PRIMARY KEY,
       name TEXT,
       username TEXT,
       updated_at TEXT
     )`,
  );
  const challenges = await sql(
    `CREATE TABLE IF NOT EXISTS tg_challenges (
       room_id TEXT PRIMARY KEY,
       chat_id TEXT NOT NULL,
       message_id INTEGER,
       challenger_id TEXT,
       challenger_name TEXT,
       announced INTEGER NOT NULL DEFAULT 0,
       created_at TEXT
     )`,
  );
  const puzzles = await sql(
    `CREATE TABLE IF NOT EXISTS tg_puzzles (
       id TEXT PRIMARY KEY,
       fen TEXT NOT NULL,
       best TEXT NOT NULL,
       theme TEXT,
       options TEXT NOT NULL
     )`,
  );
  const answers = await sql(
    `CREATE TABLE IF NOT EXISTS tg_puzzle_answers (
       key TEXT NOT NULL,
       user_id TEXT NOT NULL,
       chat_id TEXT,
       choice TEXT,
       correct INTEGER NOT NULL DEFAULT 0,
       rank INTEGER NOT NULL DEFAULT 0,
       answered_at TEXT,
       PRIMARY KEY (key, user_id)
     )`,
  );
  const daily = await sql(
    `CREATE TABLE IF NOT EXISTS tg_daily (
       chat_id TEXT NOT NULL,
       day TEXT NOT NULL,
       puzzle_id TEXT,
       message_id INTEGER,
       sent_at TEXT,
       PRIMARY KEY (chat_id, day)
     )`,
  );
  // So'rovnoma (poll) → masala kaliti: `poll_answer` shu yerdan topiladi.
  const polls = await sql(
    `CREATE TABLE IF NOT EXISTS tg_polls (
       poll_id TEXT PRIMARY KEY,
       key TEXT NOT NULL,
       chat_id TEXT,
       puzzle_id TEXT,
       correct_option INTEGER NOT NULL DEFAULT 0,
       created_at TEXT
     )`,
  );
  // Kunlik eslatma oladigan foydalanuvchilar (botni shaxsiy chatda ishga tushirganlar).
  const reminders = await sql(
    `CREATE TABLE IF NOT EXISTS tg_reminders (
       user_id TEXT PRIMARY KEY,
       active INTEGER NOT NULL DEFAULT 1,
       started_at TEXT,
       last_sent TEXT
     )`,
  );
  // Tez o'yin e'loni: qaysi guruhga qaysi xabar yuborilgani (keyin tahrirlash uchun).
  const seekAds = await sql(
    `CREATE TABLE IF NOT EXISTS tg_seek_ads (
       room_id TEXT NOT NULL,
       chat_id TEXT NOT NULL,
       message_id INTEGER,
       created_at TEXT,
       PRIMARY KEY (room_id, chat_id)
     )`,
  );
  // Avval bot bilan muloqot qilgan foydalanuvchilarni ro'yxatga qo'shamiz;
  // bot shaxsiy chatga yoza olmaganlarni keyin cron o'chirib qo'yadi.
  if (reminders.ok && users.ok) {
    await sql(
      `INSERT OR IGNORE INTO tg_reminders (user_id, active, started_at)
       SELECT user_id, 1, ? FROM tg_users`,
      [new Date().toISOString()],
    );
  }
  schemaDone =
    groups.ok &&
    players.ok &&
    users.ok &&
    challenges.ok &&
    puzzles.ok &&
    answers.ok &&
    daily.ok &&
    polls.ok &&
    reminders.ok &&
    seekAds.ok;
  return schemaDone;
}

/* --- Guruhlar ------------------------------------------------------------- */

export async function saveGroup(chat) {
  if (!chat?.id) return;
  const chatId = String(chat.id);
  const row = {
    chat_id: chatId,
    title: String(chat.title ?? chat.username ?? chatId).slice(0, 120),
    kind: String(chat.type ?? 'group'),
    active: 1,
    added_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  if (await db()) {
    await sql(
      `INSERT INTO tg_groups (chat_id, title, kind, active, added_at, updated_at)
       VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT(chat_id) DO UPDATE SET
         title = excluded.title,
         kind = excluded.kind,
         active = 1,
         updated_at = excluded.updated_at`,
      [row.chat_id, row.title, row.kind, row.added_at, row.updated_at],
    );
    return;
  }
  mem.groups.set(chatId, row);
}

export async function deactivateGroup(chatId) {
  const id = String(chatId ?? '');
  if (!id) return;
  if (await db()) {
    await sql('UPDATE tg_groups SET active = 0, updated_at = ? WHERE chat_id = ?', [
      new Date().toISOString(),
      id,
    ]);
    return;
  }
  const row = mem.groups.get(id);
  if (row) mem.groups.set(id, { ...row, active: 0 });
}

/** Kunlik masala yuboriladigan guruhlar. */
export async function activeGroups() {
  if (await db()) {
    const res = await sql('SELECT chat_id, title FROM tg_groups WHERE active = 1 LIMIT 1000');
    return res.ok ? res.rows.map(([chatId, title]) => ({ chatId: String(chatId), title: title ?? '' })) : [];
  }
  return [...mem.groups.values()].filter((g) => g.active).map((g) => ({ chatId: g.chat_id, title: g.title }));
}

/** Botni shaxsiy chatda ishga tushirgan foydalanuvchini eslatma ro'yxatiga qo'shadi. */
export async function registerReminderUser(userId) {
  const id = String(userId ?? '').trim();
  if (!/^\d{1,20}$/.test(id)) return;
  const now = new Date().toISOString();
  if (await db()) {
    await sql(
      `INSERT INTO tg_reminders (user_id, active, started_at) VALUES (?, 1, ?)
       ON CONFLICT(user_id) DO UPDATE SET active = 1`,
      [id, now],
    );
    return;
  }
  const prev = mem.reminders.get(id);
  mem.reminders.set(id, { userId: id, active: 1, startedAt: prev?.startedAt ?? now, lastSent: prev?.lastSent ?? null });
}

/** Bugun hali eslatma olmagan faol foydalanuvchilar. */
export async function activeReminderUsers(day, limit = 500) {
  const take = Math.max(1, Math.min(1000, Number(limit) || 500));
  if (await db()) {
    const res = await sql(
      `SELECT user_id FROM tg_reminders
       WHERE active = 1 AND (last_sent IS NULL OR last_sent <> ?)
       ORDER BY COALESCE(last_sent, '') ASC LIMIT ${take}`,
      [String(day)],
    );
    return res.ok ? res.rows.map(([id]) => String(id)) : [];
  }
  return [...mem.reminders.values()]
    .filter((r) => r.active && r.lastSent !== day)
    .slice(0, take)
    .map((r) => r.userId);
}

/** Eslatma yuborilgan kunni belgilaydi. */
export async function markReminderSent(userId, day) {
  const id = String(userId ?? '').trim();
  if (!id) return;
  if (await db()) {
    await sql('UPDATE tg_reminders SET last_sent = ? WHERE user_id = ?', [String(day), id]);
    return;
  }
  const row = mem.reminders.get(id);
  if (row) mem.reminders.set(id, { ...row, lastSent: day });
}

/** Bot shaxsiy chatga yoza olmasa (bloklangan/o'chirilgan) ro'yxatdan chiqaradi. */
export async function deactivateReminderUser(userId) {
  const id = String(userId ?? '').trim();
  if (!id) return;
  if (await db()) {
    await sql('UPDATE tg_reminders SET active = 0 WHERE user_id = ?', [id]);
    return;
  }
  const row = mem.reminders.get(id);
  if (row) mem.reminders.set(id, { ...row, active: 0 });
}

/* --- Foydalanuvchilar va guruh a'zolari ----------------------------------- */

export async function saveUser(from) {
  if (!from?.id) return;
  const userId = String(from.id);
  const name = [from.first_name, from.last_name].filter(Boolean).join(' ').trim() || String(from.username ?? '');
  const row = { userId, name: name.slice(0, 60), username: from.username ?? null, at: new Date().toISOString() };
  if (await db()) {
    await sql(
      `INSERT INTO tg_users (user_id, name, username, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET name = excluded.name, username = excluded.username, updated_at = excluded.updated_at`,
      [row.userId, row.name, row.username, row.at],
    );
    return;
  }
  mem.users.set(userId, row);
}

export async function saveGroupPlayer(chatId, from) {
  if (!chatId || !from?.id) return;
  const id = String(chatId);
  const userId = String(from.id);
  const name = [from.first_name, from.last_name].filter(Boolean).join(' ').trim() || String(from.username ?? '');
  const row = { chatId: id, userId, name: name.slice(0, 60), username: from.username ?? null, at: new Date().toISOString() };
  if (await db()) {
    await sql(
      `INSERT INTO tg_group_players (chat_id, user_id, name, username, last_seen) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(chat_id, user_id) DO UPDATE SET name = excluded.name, username = excluded.username, last_seen = excluded.last_seen`,
      [row.chatId, row.userId, row.name, row.username, row.at],
    );
    return;
  }
  mem.players.set(`${id}:${userId}`, row);
}

/** Guruhda ko'rilgan a'zolar (ismi bilan). */
export async function groupPlayers(chatId) {
  const id = String(chatId ?? '');
  if (await db()) {
    const res = await sql('SELECT user_id, name FROM tg_group_players WHERE chat_id = ? LIMIT 500', [id]);
    return res.ok ? res.rows.map(([userId, name]) => ({ userId: String(userId), name: name ?? '' })) : [];
  }
  return [...mem.players.values()]
    .filter((p) => p.chatId === id)
    .map((p) => ({ userId: p.userId, name: p.name }));
}

/* --- Tez o'yin e'loni (guruhlardagi xabar) -------------------------------- */

/** E'lon yuborilgan guruh va xabar id sini saqlaydi. */
export async function saveSeekAd(roomId, chatId, messageId) {
  const room = String(roomId ?? '');
  const chat = String(chatId ?? '');
  const msg = Number(messageId) || null;
  if (!room || !chat || !msg) return;
  if (await db()) {
    await sql(
      `INSERT OR REPLACE INTO tg_seek_ads (room_id, chat_id, message_id, created_at) VALUES (?, ?, ?, ?)`,
      [room, chat, msg, new Date().toISOString()],
    );
    return;
  }
  if (!mem.seekAds.has(room)) mem.seekAds.set(room, new Map());
  mem.seekAds.get(room).set(chat, msg);
}

/** Xona e'loni yuborilgan barcha guruhlar: `[{ chatId, messageId }]`. */
export async function seekAdsOf(roomId) {
  const room = String(roomId ?? '');
  if (await db()) {
    const res = await sql('SELECT chat_id, message_id FROM tg_seek_ads WHERE room_id = ?', [room]);
    return res.ok ? res.rows.map(([chatId, messageId]) => ({ chatId: String(chatId), messageId: Number(messageId) })) : [];
  }
  const rows = mem.seekAds.get(room);
  return rows ? [...rows.entries()].map(([chatId, messageId]) => ({ chatId, messageId })) : [];
}

/** E'lon yozuvlarini o'chiradi (xabar tahrirlangach). */
export async function clearSeekAds(roomId) {
  const room = String(roomId ?? '');
  if (await db()) {
    await sql('DELETE FROM tg_seek_ads WHERE room_id = ?', [room]);
    return;
  }
  mem.seekAds.delete(room);
}

/* --- Guruh jangi (chaqiruv) ----------------------------------------------- */

export async function saveChallenge({ roomId, chatId, messageId, challengerId, challengerName }) {
  const row = {
    roomId: String(roomId),
    chatId: String(chatId),
    messageId: Number(messageId) || null,
    challengerId: String(challengerId ?? ''),
    challengerName: String(challengerName ?? '').slice(0, 60),
    at: new Date().toISOString(),
  };
  if (await db()) {
    await sql(
      `INSERT OR REPLACE INTO tg_challenges (room_id, chat_id, message_id, challenger_id, challenger_name, announced, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?)`,
      [row.roomId, row.chatId, row.messageId, row.challengerId, row.challengerName, row.at],
    );
    return;
  }
  mem.challenges.set(row.roomId, { ...row, announced: 0 });
}

async function challengeOf(roomId) {
  const id = String(roomId ?? '');
  if (await db()) {
    const res = await sql(
      'SELECT room_id, chat_id, message_id, challenger_id, challenger_name, announced FROM tg_challenges WHERE room_id = ?',
      [id],
    );
    if (!res.ok || !res.rows[0]) return null;
    const [room, chatId, messageId, challengerId, challengerName, announced] = res.rows[0];
    return {
      roomId: String(room),
      chatId: String(chatId),
      messageId: messageId === null ? null : Number(messageId),
      challengerId: challengerId ? String(challengerId) : '',
      challengerName: challengerName ?? '',
      announced: Number(announced ?? 0) || 0,
    };
  }
  return mem.challenges.get(id) ?? null;
}

/**
 * Guruh jangi tugagach natijani guruhga bir marta e'lon qiladi.
 * PVP server (`api/pvp.js`) partiyani yakunlaganda chaqiradi.
 */
export async function announceChallengeResult(room) {
  if (!room || room.status !== 'finished' || !room.result) return false;
  const challenge = await challengeOf(room.id);
  if (!challenge || challenge.announced) return false;
  if (await db()) {
    await sql('UPDATE tg_challenges SET announced = 1 WHERE room_id = ?', [room.id]);
  } else {
    challenge.announced = 1;
    mem.challenges.set(room.id, challenge);
  }

  const whiteName = esc(room.white_name || 'Oq');
  const blackName = esc(room.black_name || 'Qora');
  let text;
  if (room.result === 'draw') {
    text = `🤝 <b>${whiteName}</b> va <b>${blackName}</b> durrang o‘ynadi.`;
  } else {
    const winnerSide = room.result === 'white' ? 'white' : 'black';
    const winName = winnerSide === 'white' ? whiteName : blackName;
    const loseName = winnerSide === 'white' ? blackName : whiteName;
    const winElo = Number(winnerSide === 'white' ? room.white_elo : room.black_elo) || 1000;
    const loseElo = Number(winnerSide === 'white' ? room.black_elo : room.white_elo) || 1000;
    const delta = nextElo(winElo, loseElo, 1) - winElo;
    text = `🏆 <b>${winName}</b> <b>${loseName}</b>ni yengdi! (${delta >= 0 ? '+' : ''}${delta} ELO)`;
  }
  text += '\n\nYana jang: /play · Reyting: /top';

  await tgCall('sendMessage', {
    chat_id: challenge.chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  });
  return true;
}

/* --- Masalalar ------------------------------------------------------------ */

/** Kunlik masala vaqtlari (Toshkent): 09:00, 13:00, 18:00. */
export const DAILY_SLOTS = [
  { slot: 0, hour: 9 },
  { slot: 1, hour: 13 },
  { slot: 2, hour: 18 },
];

/** Kunlik masala ketma-ketligining boshlanish sanasi (UTC). */
const DAILY_EPOCH_MS = Date.UTC(2026, 0, 1);

/**
 * Navbatdagi masala indeksi: har bir yuborishda indeks aynan 1 taga oshadi.
 * Shuning uchun baza tugaguncha (2548 ta yuborish ≈ 849 kun) birorta masala
 * takrorlanmaydi; keyin yana boshidan aylanadi.
 */
export function dailyIndex(date = tashkentDate(), slot = 0) {
  const dayNumber = Math.floor((Date.parse(`${date}T00:00:00Z`) - DAILY_EPOCH_MS) / 86_400_000) || 0;
  const slotNumber = Math.max(0, Math.min(DAILY_SLOTS.length - 1, Number(slot) || 0));
  const raw = dayNumber * DAILY_SLOTS.length + slotNumber;
  return ((raw % PUZZLES.length) + PUZZLES.length) % PUZZLES.length;
}

/**
 * Kunlik masala (Toshkent sanasi va vaqt sloti bo'yicha).
 * Barcha guruhlar o'sha vaqtda bir xil masalani oladi va u takrorlanmaydi.
 */
export function dailyPuzzle(date = tashkentDate(), slot = 0) {
  return PUZZLES[dailyIndex(date, slot)];
}

/** Hozirgi Toshkent vaqti bo'yicha yuborilishi kerak bo'lgan slotlar. */
export function dailySlotsDue(now = Date.now()) {
  const local = new Date(now + TASHKENT_OFFSET_MS);
  const localMinute = local.getUTCHours() * 60 + local.getUTCMinutes();
  return DAILY_SLOTS.filter((s) => localMinute >= s.hour * 60);
}

export function puzzleById(id) {
  return PUZZLES.find((p) => p.id === id) ?? null;
}

/** Kunlik masala kaliti: bitta masala — bitta javob. */
export const dailyKey = (date, puzzleId) => `d:${date}:${puzzleId}`;

/** FEN dan oddiy matnli taxta (Telegram `<pre>` uchun). */
export function puzzleBoard(fen) {
  const map = new Map();
  const parts = String(fen ?? '').split(':');
  for (let i = 1; i < parts.length; i += 1) {
    for (const raw of parts[i].split(',')) {
      const m = raw.trim().match(/^([wb])([a-h])([1-8])(K?)$/i);
      if (!m) continue;
      map.set(`${m[2].toLowerCase()}${m[3]}`, { black: m[1].toLowerCase() === 'b', king: Boolean(m[4]) });
    }
  }
  const files = 'a b c d e f g h';
  const lines = [`  ${files}`];
  for (let rank = 8; rank >= 1; rank -= 1) {
    const cells = [];
    for (const file of 'abcdefgh') {
      const cell = map.get(`${file}${rank}`);
      if (!cell) cells.push('·');
      else if (!cell.black) cells.push(cell.king ? '◉' : '○');
      else cells.push(cell.king ? '◍' : '●');
    }
    lines.push(`${rank} ${cells.join(' ')}`);
  }
  return lines.join('\n');
}

/** Masalada qaysi tomon yurishi (FEN boshi: `W:` yoki `B:`). */
export function puzzleSide(puzzle) {
  return /^B:/i.test(String(puzzle?.fen ?? '').trim()) ? 'black' : 'white';
}

/** So'rovnoma (poll) savoli. */
export function puzzleQuestion(puzzle) {
  return `${puzzleSide(puzzle) === 'black' ? 'Qoralar' : 'Oqlar'} uchun eng kuchli 1-yurishni toping:`;
}

/** Eski nom (moslik uchun). */
export const PUZZLE_QUESTION = 'Oqlar uchun eng kuchli 1-yurishni toping:';

/** Masala rasmi manzili (barcha masalalarning rasmi bor). */
export function puzzlePhotoUrl(puzzleId) {
  const base = String(process.env.TELEGRAM_WEBAPP_URL || '').trim().replace(/\/+$/, '');
  const id = String(puzzleId ?? '').trim();
  return base && id ? `${base}/puzzles/${encodeURIComponent(id)}.png` : '';
}

/** Masalaning to'g'ri birinchi yurishi (quiz varianti). */
export function puzzleFirstMove(puzzle) {
  return puzzle.options.find((o) => o.ok)?.move ?? puzzle.best;
}

/** Javob matni: birinchi yurish va butun majburiy davom. */
export function puzzleAnswer(puzzle) {
  const line = Array.isArray(puzzle.line) ? puzzle.line.filter(Boolean) : [];
  if (line.length > 1) return line.join(' → ');
  const first = puzzleFirstMove(puzzle);
  return first === puzzle.best ? first : `${first} (to‘liq: ${puzzle.best})`;
}

/** Masala variantlari: 1 to'g'ri + 3 chalg'ituvchi. */
export function puzzlePoll(puzzle) {
  // Asosiy manba — masalaning o'z variantlari (_puzzles.js).
  if (Array.isArray(puzzle?.options) && puzzle.options.length >= 2) {
    const correct = puzzle.options.findIndex((o) => o.ok);
    if (correct >= 0) return { options: puzzle.options.map((o) => o.move), correct };
  }
  const saved = PUZZLE_POLLS[puzzle.id];
  if (saved && saved.options.length >= 2) return saved;
  return { options: puzzle.options.map((o) => o.move), correct: puzzle.options.findIndex((o) => o.ok) };
}

/** Poll → masala kaliti (javob kelganda kerak bo'ladi). */
export async function savePuzzlePoll({ pollId, key, chatId, puzzleId, correct }) {
  const row = {
    pollId: String(pollId),
    key: String(key),
    chatId: String(chatId),
    puzzleId: String(puzzleId),
    correct: Number(correct) || 0,
  };
  if (await db()) {
    await sql(
      `INSERT OR REPLACE INTO tg_polls (poll_id, key, chat_id, puzzle_id, correct_option, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [row.pollId, row.key, row.chatId, row.puzzleId, row.correct, new Date().toISOString()],
    );
    return;
  }
  mem.polls.set(row.pollId, row);
}

/** So'rovnoma bo'yicha masala ma'lumoti. */
export async function puzzlePollById(pollId) {
  const id = String(pollId ?? '');
  if (!id) return null;
  if (await db()) {
    const res = await sql(
      'SELECT poll_id, key, chat_id, puzzle_id, correct_option FROM tg_polls WHERE poll_id = ?',
      [id],
    );
    if (!res.ok || !res.rows[0]) return null;
    const [poll, key, chatId, puzzleId, correct] = res.rows[0];
    return {
      pollId: String(poll),
      key: String(key),
      chatId: chatId === null ? null : String(chatId),
      puzzleId: String(puzzleId),
      correct: Number(correct) || 0,
    };
  }
  return mem.polls.get(id) ?? null;
}

/**
 * Javobni yozadi. Har bir foydalanuvchi bitta masalaga bir marta javob beradi.
 * Qaytadi: `{ already, rank }` — `rank` faqat to'g'ri javobda 1..N.
 */
export async function recordPuzzleAnswer({ key, chatId, userId, choice, correct }) {
  const now = new Date().toISOString();
  if (await db()) {
    const prev = await sql('SELECT choice FROM tg_puzzle_answers WHERE key = ? AND user_id = ?', [key, userId]);
    if (prev.ok && prev.rows.length) return { already: true, rank: 0 };
    let rank = 0;
    if (correct) {
      const counted = await sql('SELECT COUNT(*) FROM tg_puzzle_answers WHERE key = ? AND correct = 1', [key]);
      rank = (counted.ok && counted.rows[0] ? Number(counted.rows[0][0]) || 0 : 0) + 1;
    }
    await sql(
      `INSERT OR REPLACE INTO tg_puzzle_answers (key, user_id, chat_id, choice, correct, rank, answered_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [key, userId, chatId, choice, correct ? 1 : 0, rank, now],
    );
    return { already: false, rank };
  }
  const answerKey = `${key}:${userId}`;
  if (mem.answers.has(answerKey)) return { already: true, rank: 0 };
  const rank = correct ? [...mem.answers.values()].filter((a) => a.key === key && a.correct).length + 1 : 0;
  mem.answers.set(answerKey, { key, userId, chatId, choice, correct: correct ? 1 : 0, rank });
  return { already: false, rank };
}

/** `tg_daily` kaliti: 09:00 sloti eski ko'rinishda (faqat sana), qolganlari `sana#slot`. */
function dailyRowKey(day, slot = 0) {
  const s = Number(slot) || 0;
  return s === 0 ? String(day) : `${day}#${s}`;
}

/** Kunlik masala shu guruhga shu vaqtda yuborilganmi. */
export async function dailySent(chatId, day, slot = 0) {
  const rowKey = dailyRowKey(day, slot);
  if (await db()) {
    const res = await sql('SELECT message_id FROM tg_daily WHERE chat_id = ? AND day = ?', [String(chatId), rowKey]);
    return Boolean(res.ok && res.rows.length);
  }
  return mem.daily.has(`${chatId}:${rowKey}`);
}

export async function markDailySent(chatId, day, puzzleId, messageId, slot = 0) {
  const rowKey = dailyRowKey(day, slot);
  if (await db()) {
    await sql(
      `INSERT OR REPLACE INTO tg_daily (chat_id, day, puzzle_id, message_id, sent_at) VALUES (?, ?, ?, ?, ?)`,
      [String(chatId), rowKey, puzzleId, Number(messageId) || null, new Date().toISOString()],
    );
    return;
  }
  mem.daily.set(`${chatId}:${rowKey}`, { chatId: String(chatId), day: rowKey, puzzleId, messageId });
}

/** Foydalanuvchi ismlari (`tg_users` dan). */
export async function userNames(userIds) {
  const ids = [...new Set((userIds ?? []).map(String))].filter(Boolean).slice(0, 300);
  const out = new Map();
  if (!ids.length) return out;
  if (await db()) {
    const marks = ids.map(() => '?').join(', ');
    const res = await sql(`SELECT user_id, name FROM tg_users WHERE user_id IN (${marks})`, ids);
    if (res.ok) for (const [id, name] of res.rows) out.set(String(id), name ?? '');
    return out;
  }
  for (const id of ids) {
    const row = mem.users.get(id);
    if (row) out.set(id, row.name);
  }
  return out;
}

/** Botga yozgan oxirgi foydalanuvchilar (e'lon uchun). */
export async function recentUsers(limit = 200) {
  const take = Math.max(1, Math.min(1000, Number(limit) || 200));
  if (await db()) {
    const res = await sql(`SELECT user_id, name FROM tg_users ORDER BY updated_at DESC LIMIT ${take}`);
    return res.ok ? res.rows.map(([userId, name]) => ({ userId: String(userId), name: name ?? '' })) : [];
  }
  return [...mem.users.values()].slice(0, take).map((row) => ({ userId: row.userId, name: row.name }));
}

/**
 * Kunlik masalani chatga yuboradi: avval taxta rasmi, keyin o'sha rasmga
 * javob qilib quiz so'rovnomasi. Cron (`api/tg/cron.js`) chaqiradi, shuningdek
 * cron ishlamay qolsa, guruhdagi birinchi xabarda zaxira sifatida chaqiriladi.
 */
export async function sendPuzzle(chatId, { date = tashkentDate(), slot = 0 } = {}) {
  const puzzle = dailyPuzzle(date, slot);
  const key = dailyKey(date, puzzle.id);
  const sideName = puzzleSide(puzzle) === 'black' ? 'Qoralar' : 'Oqlar';
  const caption = [
    `🧩 <b>KUN MASALASI: ${sideName} boshlaydi va yutadi!</b>`,
    `<i>Mavzu: ${esc(puzzle.theme)}</i>`,
  ].join('\n');

  const photoUrl = puzzlePhotoUrl(puzzle.id);
  let sent = photoUrl
    ? await tgCall('sendPhoto', {
        chat_id: chatId,
        photo: photoUrl,
        caption,
        parse_mode: 'HTML',
      })
    : { ok: false, data: null, error: 'no-photo-url' };
  // Rasm yuborilmasa (noto'g'ri URL, ruxsat yo'q), matnli taxtaga o'tamiz.
  if (!sent.ok || !sent.data?.result?.message_id) {
    sent = await tgCall('sendMessage', {
      chat_id: chatId,
      text: `${caption}\n<pre>${puzzleBoard(puzzle.fen)}</pre>`,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    });
  }

  const messageId = sent.data?.result?.message_id ?? null;
  if (!sent.ok || !messageId) {
    return { ok: false, puzzle, messageId: null, pollId: null, error: sent.error ?? 'send-failed' };
  }

  const poll = puzzlePoll(puzzle);
  const asked = await tgCall('sendPoll', {
    chat_id: chatId,
    question: puzzleQuestion(puzzle),
    options: poll.options,
    type: 'quiz',
    correct_option_id: Math.max(0, poll.correct),
    is_anonymous: false,
    allows_multiple_answers: false,
    reply_to_message_id: messageId,
    allow_sending_without_reply: true,
  });

  const pollId = asked.data?.result?.poll?.id ?? null;
  if (asked.ok && pollId) {
    await savePuzzlePoll({
      pollId,
      key,
      chatId,
      puzzleId: puzzle.id,
      correct: Math.max(0, poll.correct),
    });
  }

  return { ok: true, puzzle, messageId, pollId, error: null };
}

/** Kunlik masala yuborish vaqti (Toshkent): 09:00. */
export const DAILY_SEND_MINUTE = 9 * 60;

/**
 * Cron ishlamay qolsa ham kunlik masala yetib borishini ta'minlaydi.
 * 09:00, 13:00 va 18:00 (Toshkent) dan keyin, har bir slot uchun bir marta yuboradi.
 */
export async function ensureDailyPuzzle(chatId, now = Date.now()) {
  const date = tashkentDate(now);
  const due = dailySlotsDue(now);
  if (!due.length) return { ok: false, reason: 'early' };
  let count = 0;
  for (const { slot } of due) {
    if (await dailySent(chatId, date, slot)) continue;
    const result = await sendPuzzle(chatId, { date, slot });
    if (result.ok) {
      count += 1;
      await markDailySent(chatId, date, result.puzzle.id, result.messageId, slot);
    }
  }
  if (!count) return { ok: false, reason: 'already-sent' };
  return { ok: true, sent: count };
}

/** Mini App havolasi (startapp parametri bilan). */
export async function botStartApp(param) {
  const shortName = String(process.env.TELEGRAM_WEBAPP_SHORT_NAME || '').trim().replace(/\/+$/, '');
  const base = shortName || `https://t.me/${await tgBotUsername()}/app`;
  return `${base}?startapp=${encodeURIComponent(param)}`;
}

/** Mini App havolasi: bot ichida o'yin xonasini ochadi (startapp). */
export async function startAppUrl(roomId) {
  return botStartApp(`room_${roomId}`);
}
