/**
 * PREMIUM obuna holati — serverda saqlanadi (Turso: `premium` jadvali).
 *
 * Nima uchun server: AI Ustoz endpointi (`/api/coach`) faqat PREMIUM
 * foydalanuvchini qabul qiladi. Buning uchun obuna serverda yozilgan bo'lishi
 * kerak. Yozuv ikki yo'ldan chiqadi:
 *
 *   1. Promokod ishlatilganda (`api/promo.js`) — haqiqiy manba.
 *   2. Eski obunalar: promo_use jadvalida kod tarixi bo'lsa, o'shandan
 *      hisoblanadi (initData bilan kelgan Telegram foydalanuvchisi uchun).
 *
 * Kim: Telegram ichida `initData` imzosidan olinadigan id (`tg:<id>`),
 * brauzerda esa qurilma belgisi (`dev:<pid>`). PVP bilan bir xil kalit.
 */
import { ensureSchema, sql, storeReady } from './_store.js';
import { verifyInitData } from './_tg.js';

const mem = new Map();
let schemaDone = false;

async function db() {
  if (!storeReady()) return false;
  if (schemaDone) return true;
  await ensureSchema();
  const res = await sql(
    `CREATE TABLE IF NOT EXISTS premium (
       pid TEXT PRIMARY KEY,
       until TEXT NOT NULL,
       updated_at TEXT NOT NULL
     )`,
  );
  schemaDone = res.ok;
  return schemaDone;
}

/** So'rovdan foydalanuvchi kalitini oladi. Topilmasa `null`. */
export function premiumKey(body) {
  const verified = body?.initData ? verifyInitData(String(body.initData)) : null;
  if (verified?.user?.id) {
    const who = verified.user.username ? `@${verified.user.username}` : `id:${verified.user.id}`;
    return { key: `tg:${verified.user.id}`, who, tg: true };
  }
  const pid = String(body?.pid ?? '')
    .replace(/[^a-zA-Z0-9-]/g, '')
    .slice(0, 40);
  return pid ? { key: `dev:${pid}`, who: `dev:${pid}`, tg: false } : null;
}

/** Obunaning tugash vaqti (ms). Yo'q bo'lsa 0. */
export async function premiumUntil(key) {
  if (!key) return 0;
  if (await db()) {
    const res = await sql('SELECT until FROM premium WHERE pid = ?', [key]);
    if (!res.ok || !res.rows[0]) return 0;
    const value = Date.parse(String(res.rows[0][0]));
    return Number.isFinite(value) ? value : 0;
  }
  return mem.get(key) ?? 0;
}

/** Obunani `until` (ms) gacha uzaytiradi. Eski muddat qisqarmaydi. */
export async function grantUntil(key, until) {
  if (!key || !Number.isFinite(until) || until <= 0) return 0;
  const current = await premiumUntil(key);
  const next = Math.max(current, until);
  if (next === current) return current;
  const now = new Date().toISOString();
  if (await db()) {
    await sql(
      `INSERT INTO premium (pid, until, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(pid) DO UPDATE SET until = excluded.until, updated_at = excluded.updated_at`,
      [key, new Date(next).toISOString(), now],
    );
    return next;
  }
  mem.set(key, next);
  return next;
}

/** Promokod bergan kunlarni yozadi: hozirdan boshlab `days` kun. */
export async function grantPremium(body, days) {
  const id = premiumKey(body);
  if (!id) return 0;
  const add = Math.max(0, Math.round(Number(days) || 0));
  if (!add) return 0;
  const base = Math.max(Date.now(), await premiumUntil(id.key));
  return grantUntil(id.key, base + add * 86_400_000);
}

/** Eski promokod tarixidan obuna muddatini tiklaydi (faqat Telegram id). */
async function legacyUntil(who) {
  if (!who || !storeReady() || who.startsWith('dev:')) return 0;
  await ensureSchema();
  const res = await sql(
    `SELECT p.used_at, c.days FROM promo_use p
       JOIN promo_codes c ON c.code = p.code
      WHERE p.who = ? AND c.kind = 'pro'`,
    [who],
  );
  if (!res.ok) return 0;
  let best = 0;
  for (const [usedAt, days] of res.rows) {
    const start = Date.parse(String(usedAt));
    if (!Number.isFinite(start)) continue;
    const end = start + Number(days ?? 0) * 86_400_000;
    if (end > best) best = end;
  }
  return best;
}

/**
 * Foydalanuvchi PREMIUM mi? `{ active, key, until }` qaytaradi.
 */
export async function premiumStatus(body) {
  const id = premiumKey(body);
  if (!id) return { active: false, key: null, until: 0 };
  const stored = await premiumUntil(id.key);
  if (stored > Date.now()) return { active: true, key: id.key, until: stored };
  const legacy = await legacyUntil(id.who);
  if (legacy > Date.now()) {
    await grantUntil(id.key, legacy);
    return { active: true, key: id.key, until: legacy };
  }
  return { active: false, key: id.key, until: 0 };
}
