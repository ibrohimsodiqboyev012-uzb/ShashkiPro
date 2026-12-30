/**
 * Ustoz AI kunlik bepul limiti (kuniga 1 ta).
 *
 * PREMIUM obunachilarga limit qo'llanilmaydi. Bepul foydalanuvchi kuniga
 * bitta tahlil oladi. Limit tugagach, ilova tanga evaziga qo'shimcha tahlil
 * (`extra: true`) so'rashi yoki PREMIUM sotib olishi mumkin.
 */
import { ensureSchema, sql, storeReady } from './_store.js';
import { tgPlayer } from './_tg.js';

let tableReady = false;

async function db() {
  if (!storeReady()) return false;
  if (tableReady) return true;
  await ensureSchema();
  const res = await sql(
    `CREATE TABLE IF NOT EXISTS coach_quota (
       pid TEXT NOT NULL,
       day TEXT NOT NULL,
       count INTEGER NOT NULL DEFAULT 0,
       updated_at TEXT NOT NULL,
       PRIMARY KEY (pid, day)
     )`,
  );
  tableReady = res.ok;
  return tableReady;
}

/** Toshkent (UTC+5) sanasi: YYYY-MM-DD. */
function dayKey() {
  return new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * Bepul tahlil kvotasini tekshiradi va sarflaydi.
 * `extra` — tanga evaziga olingan qo'shimcha tahlil.
 */
export async function consumeCoachQuota(initData, extra = false) {
  const me = tgPlayer(initData);
  if (!me) return { allowed: false, code: 'premium', used: 0, limit: 1 };
  const day = dayKey();
  if (!(await db())) {
    // Baza yo'q: limitni hisoblab bo'lmaydi, lekin ilovani bloklamaymiz.
    return { allowed: true, code: null, used: 1, limit: 1, day, free: true };
  }
  const current = await sql('SELECT count FROM coach_quota WHERE pid = ? AND day = ?', [me.pid, day]);
  const used = current.ok && current.rows[0] ? Math.max(0, Number(current.rows[0][0]) || 0) : 0;
  if (used >= 1 && !extra) {
    return { allowed: false, code: 'daily-limit', used, limit: 1, day };
  }
  const now = new Date().toISOString();
  await sql(
    `INSERT INTO coach_quota (pid, day, count, updated_at) VALUES (?, ?, 1, ?)
     ON CONFLICT(pid, day) DO UPDATE SET
       count = coach_quota.count + 1,
       updated_at = excluded.updated_at`,
    [me.pid, day, now],
  );
  return { allowed: true, code: null, used: used + 1, limit: 1, day, free: used < 1, paid: used >= 1 };
}
