/**
 * POST /api/wallet — hamyon va streak holatini Telegram akkaunti bo'yicha
 * serverda saqlash va qurilmalar o'rtasida sinxronlash.
 *
 *   action: "sync" { initData, state: { coins, earned, spent, proUntil, codes,
 *                    streakLast, streak, streakBest, clientTs } }
 *        -> { ok, state: { ...shu maydonlar, proUntil } }
 *
 * Qoidalar:
 *   • Kim: faqat imzosi tekshirilgan Telegram `initData` (`tg:<id>`).
 *   • Har bir qurilma o'zgarishdan keyin `clientTs` (mutation vaqti) bilan
 *     butun holatni yuboradi. Serverda oxirgi zarba g'olib: yangi `clientTs`
 *     eskisidan katta bo'lsa qabul qilinadi, aks holda serverdagi holat
 *     qaytariladi.
 *   • Birinchi marta qator bo'lmasa — kelgan holat saqlanadi.
 *   • PREMIUM: `pro_until` `premium` jadvali bilan bog'lanadi. Serverdagi
 *     obuna (admin/promokod) ham javobda qaytadi; mijozdagi yuqori muddat
 *     serverga o'tadi.
 */
import { grantUntil, premiumUntil } from './_premium.js';
import { clientIp, ensureSchema, rateLimit, readJson, sql, storeReady } from './_store.js';
import { verifyInitData } from './_tg.js';

const MAX_PRO_AHEAD_MS = 5 * 365 * 86_400_000;
const mem = new Map();
let schemaDone = false;

async function db() {
  if (!storeReady()) return false;
  if (schemaDone) return true;
  await ensureSchema();
  const res = await sql(
    `CREATE TABLE IF NOT EXISTS tg_wallet (
       user_id TEXT PRIMARY KEY,
       coins INTEGER NOT NULL DEFAULT 0,
       earned INTEGER NOT NULL DEFAULT 0,
       spent INTEGER NOT NULL DEFAULT 0,
       pro_until INTEGER NOT NULL DEFAULT 0,
       codes TEXT,
       streak_last TEXT,
       streak INTEGER NOT NULL DEFAULT 0,
       streak_best INTEGER NOT NULL DEFAULT 0,
       client_ts INTEGER NOT NULL DEFAULT 0,
       updated_at TEXT NOT NULL
     )`,
  );
  schemaDone = res.ok;
  return schemaDone;
}

const int = (v, min = 0, max = 1_000_000_000) => {
  const n = Math.floor(Number(v) || 0);
  return Math.min(max, Math.max(min, n));
};

function cleanCodes(raw) {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim().toUpperCase()))].slice(
    0,
    200,
  );
}

function cleanState(raw, now = Date.now()) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    coins: int(s.coins),
    earned: int(s.earned),
    spent: int(s.spent),
    pro_until: Math.min(now + MAX_PRO_AHEAD_MS, int(s.proUntil, 0, 9_000_000_000_000)),
    codes: JSON.stringify(cleanCodes(s.codes)),
    streak_last: typeof s.streakLast === 'string' ? s.streakLast.slice(0, 10) : '',
    streak: int(s.streak, 0, 100_000),
    streak_best: int(s.streakBest, 0, 100_000),
    client_ts: int(s.clientTs, 0, 9_000_000_000_000),
  };
}

const rowToState = (row) => {
  let codes = [];
  try {
    const parsed = JSON.parse(row.codes || '[]');
    codes = Array.isArray(parsed) ? parsed : [];
  } catch {
    codes = [];
  }
  return {
    coins: Number(row.coins) || 0,
    earned: Number(row.earned) || 0,
    spent: Number(row.spent) || 0,
    proUntil: Number(row.pro_until) || 0,
    codes,
    streakLast: row.streak_last ?? '',
    streak: Number(row.streak) || 0,
    streakBest: Number(row.streak_best) || 0,
    clientTs: Number(row.client_ts) || 0,
  };
};

async function loadRow(userId) {
  if (await db()) {
    const res = await sql(
      `SELECT user_id, coins, earned, spent, pro_until, codes, streak_last, streak, streak_best, client_ts
       FROM tg_wallet WHERE user_id = ?`,
      [userId],
    );
    if (!res.ok || !res.rows[0]) return null;
    const [id, coins, earned, spent, proUntil, codes, streakLast, streak, streakBest, clientTs] = res.rows[0];
    return {
      user_id: String(id),
      coins,
      earned,
      spent,
      pro_until: proUntil,
      codes,
      streak_last: streakLast,
      streak,
      streak_best: streakBest,
      client_ts: clientTs,
    };
  }
  return mem.get(userId) ?? null;
}

async function saveRow(userId, row) {
  const now = new Date().toISOString();
  row.user_id = userId;
  row.updated_at = now;
  if (await db()) {
    await sql(
      `INSERT INTO tg_wallet (user_id, coins, earned, spent, pro_until, codes, streak_last, streak, streak_best, client_ts, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         coins = excluded.coins,
         earned = excluded.earned,
         spent = excluded.spent,
         pro_until = excluded.pro_until,
         codes = excluded.codes,
         streak_last = excluded.streak_last,
         streak = excluded.streak,
         streak_best = excluded.streak_best,
         client_ts = excluded.client_ts,
         updated_at = excluded.updated_at`,
      [
        userId,
        row.coins,
        row.earned,
        row.spent,
        row.pro_until,
        row.codes,
        row.streak_last,
        row.streak,
        row.streak_best,
        row.client_ts,
        now,
      ],
    );
    return;
  }
  mem.set(userId, row);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method' });
  }
  const body = readJson(req, 8000);
  if (!body) return res.status(400).json({ ok: false, error: 'bad-json' });
  if (!rateLimit(`wallet:${clientIp(req)}`, 600, 10 * 60 * 1000)) {
    return res.status(429).json({ ok: false, error: 'busy', message: 'Juda ko‘p so‘rov.' });
  }

  const verified = body.initData ? verifyInitData(String(body.initData)) : null;
  const user = verified?.user;
  if (!user?.id) return res.status(401).json({ ok: false, error: 'who' });

  const userId = String(user.id);
  const key = `tg:${userId}`;
  const now = Date.now();
  const incoming = cleanState(body.state, now);

  let row = await loadRow(userId);
  if (!row) {
    row = { ...incoming };
    await saveRow(userId, row);
  } else if (incoming.client_ts > (Number(row.client_ts) || 0)) {
    row = { ...incoming };
    await saveRow(userId, row);
  }

  // Serverdagi PREMIUM (admin/promokod) bilan birlashtiramiz.
  const rowPro = Number(row.pro_until) || 0;
  if (rowPro > 0) {
    const serverPro = await premiumUntil(key);
    if (rowPro > serverPro) await grantUntil(key, rowPro);
  }
  const premium = await premiumUntil(key);
  const state = rowToState(row);
  state.proUntil = Math.max(state.proUntil, premium);

  return res.status(200).json({ ok: true, state });
}
