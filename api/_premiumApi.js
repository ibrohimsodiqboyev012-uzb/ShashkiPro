/**
 * POST /api/premium — PREMIUM holatini serverdan olish.
 *
 *   action: "status" -> { ok, active, until, days }
 *
 * Admin panel orqali berilgan PREMIUM ham shu yo'l bilan ilovaga yetadi.
 * Shu bilan birga foydalanuvchining username'i `tg_users` ga yoziladi —
 * admin tezkor qidiruvda @username bo'yicha topa oladi.
 */
import { premiumStatus } from './_premium.js';
import { clientIp, ensureSchema, rateLimit, readJson, sql, storeReady } from './_store.js';
import { verifyInitData } from './_tg.js';

async function rememberUser(verified) {
  const user = verified?.user;
  if (!user?.id || !storeReady()) return;
  await ensureSchema();
  await sql(
    `CREATE TABLE IF NOT EXISTS tg_users (
       user_id TEXT PRIMARY KEY,
       name TEXT,
       username TEXT,
       updated_at TEXT
     )`,
  );
  const name =
    [user.first_name, user.last_name].filter(Boolean).join(' ').trim().slice(0, 60) ||
    String(user.username ?? '').slice(0, 60);
  await sql(
    `INSERT INTO tg_users (user_id, name, username, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       name = excluded.name,
       username = excluded.username,
       updated_at = excluded.updated_at`,
    [String(user.id), name || null, user.username ?? null, new Date().toISOString()],
  );
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method' });
  }
  const body = readJson(req, 4000);
  if (!body) return res.status(400).json({ ok: false, error: 'bad-json' });
  if (!rateLimit(`prem:${clientIp(req)}`, 240, 60 * 60 * 1000)) {
    return res.status(429).json({ ok: false, error: 'busy', message: 'Juda ko‘p so‘rov.' });
  }

  const verified = body.initData ? verifyInitData(String(body.initData)) : null;
  await rememberUser(verified);

  const status = await premiumStatus(body);
  const active = Boolean(status.active);
  const days = active ? Math.max(1, Math.ceil((status.until - Date.now()) / 86_400_000)) : 0;
  return res.status(200).json({ ok: true, active, until: active ? status.until : 0, days });
}
