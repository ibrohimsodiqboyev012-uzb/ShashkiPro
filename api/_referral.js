/**
 * Referal tizimi — faqat 100% yangi Telegram foydalanuvchi uchun.
 *
 * Qat'iy qoida:
 *   • `/start ref_<id>` kelganda avval baza tekshiriladi (`tg_users`,
 *     `pvp_ratings.telegram_id`). Foydalanuvchi avval botga kirgan yoki
 *     ilovani ochgan bo'lsa, `referred_by` yozilmaydi va bonus berilmaydi.
 *   • Faqat bazada umuman yo'q telegram_id birinchi marta referal havolasi
 *     bilan kelganda `referred_by` saqlanadi.
 *   • Bonus birinchi partiya tugagandan keyin beriladi: taklif qiluvchiga
 *     +100, kirgan odamga +50 tanga. Tanga `tg_coins.pending` ga yoziladi;
 *     Mini App uni `/api/referral` orqali oladi.
 */
import { ensureSchema, sql, storeReady } from './_store.js';
import { tgPlayer } from './_tg.js';

export const REFERRAL_REWARD = { inviter: 100, invitee: 50 };

let schemaDone = false;

async function db() {
  if (!storeReady()) return false;
  if (schemaDone) return true;
  await ensureSchema();
  await sql(
    `CREATE TABLE IF NOT EXISTS tg_users (
       user_id TEXT PRIMARY KEY,
       name TEXT,
       username TEXT,
       updated_at TEXT
     )`,
  );
  await sql(
    `CREATE TABLE IF NOT EXISTS tg_coins (
       pid TEXT PRIMARY KEY,
       pending INTEGER NOT NULL DEFAULT 0,
       updated_at TEXT NOT NULL
     )`,
  );
  // Eski jadvalga yangi ustunlar (mavjud bo'lsa xato e'tiborsiz qoladi).
  await sql('ALTER TABLE tg_users ADD COLUMN referred_by TEXT');
  await sql('ALTER TABLE tg_users ADD COLUMN bonus_paid INTEGER NOT NULL DEFAULT 0');
  const info = await sql('PRAGMA table_info(tg_users)');
  const cols = info.ok ? info.rows.map((row) => String(row[1])) : [];
  schemaDone = cols.includes('referred_by') && cols.includes('bonus_paid');
  return schemaDone;
}

const tgId = (value) => {
  const text = String(value ?? '').trim();
  return /^\d{1,20}$/.test(text) ? text : null;
};

/** Foydalanuvchi bazada allaqachon bormi? (bot yoki Mini App orqali) */
export async function userExists(userId) {
  const id = tgId(userId);
  if (!id) return true; // noto'g'ri id — "yangi" deb hisoblamaymiz
  if (!(await db())) return true; // baza yo'q: bonus berilmaydi
  const bot = await sql('SELECT 1 FROM tg_users WHERE user_id = ?', [id]);
  if (bot.ok && bot.rows.length) return true;
  const app = await sql('SELECT 1 FROM pvp_ratings WHERE telegram_id = ?', [Number(id)]);
  return Boolean(app.ok && app.rows.length);
}

async function inviterExists(inviterId) {
  const id = tgId(inviterId);
  if (!id) return false;
  if (!(await db())) return false;
  const bot = await sql('SELECT 1 FROM tg_users WHERE user_id = ?', [id]);
  if (bot.ok && bot.rows.length) return true;
  const app = await sql('SELECT 1 FROM pvp_ratings WHERE telegram_id = ?', [Number(id)]);
  return Boolean(app.ok && app.rows.length);
}

/**
 * `referred_by` ni yozadi. Faqat bo'sh bo'lsa va bonus berilmagan bo'lsa.
 * `true` — biriktirildi.
 */
export async function bindReferrer(userId, inviterId) {
  const id = tgId(userId);
  const inviter = tgId(inviterId);
  if (!id || !inviter || id === inviter) return false;
  if (!(await inviterExists(inviter))) return false;
  if (!(await db())) return false;
  const res = await sql(
    'UPDATE tg_users SET referred_by = ? WHERE user_id = ? AND referred_by IS NULL AND bonus_paid = 0',
    [inviter, id],
  );
  return res.ok;
}

async function addPending(pid, amount) {
  const now = new Date().toISOString();
  return sql(
    `INSERT INTO tg_coins (pid, pending, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(pid) DO UPDATE SET
       pending = tg_coins.pending + excluded.pending,
       updated_at = excluded.updated_at`,
    [pid, amount, now],
  );
}

/**
 * Birinchi partiya tugagach bonus beriladi. Ikki marta berilmaydi.
 * `true` — bonus hozir berildi.
 */
export async function payReferralAfterGame(pid) {
  const key = String(pid ?? '');
  if (!key.startsWith('tg:')) return false;
  if (!(await db())) return false;
  const id = key.slice(3);
  const user = await sql('SELECT referred_by, bonus_paid FROM tg_users WHERE user_id = ?', [id]);
  if (!user.ok || !user.rows[0]) return false;
  const [inviter, paid] = user.rows[0];
  if (!inviter || Number(paid) > 0) return false;
  const rating = await sql('SELECT games FROM pvp_ratings WHERE pid = ?', [key]);
  if (!rating.ok || !rating.rows[0] || Number(rating.rows[0][0]) < 1) return false;
  // Avval belgi qo'yiladi — ikki so'rov bir vaqtda kelsa ham bonus ikki marta chiqmaydi.
  const mark = await sql('UPDATE tg_users SET bonus_paid = 1 WHERE user_id = ? AND bonus_paid = 0', [id]);
  if (!mark.ok) return false;
  await addPending(key, REFERRAL_REWARD.invitee);
  await addPending(`tg:${inviter}`, REFERRAL_REWARD.inviter);
  return true;
}

/** Serverda tanga yig'adi (Mini App `/api/referral` claim orqali oladi). */
export async function creditCoins(pid, amount) {
  const key = String(pid ?? '').trim();
  const add = Math.floor(Number(amount) || 0);
  if (!key || add <= 0) return false;
  if (!(await db())) return false;
  const res = await addPending(key, add);
  return Boolean(res.ok);
}

/** Kirgan foydalanuvchi serverda yig'ilgan referal tangalarini oladi. */
export async function claimCoins(initData) {
  const me = tgPlayer(initData);
  if (!me || !(await db())) return 0;
  const res = await sql('SELECT pending FROM tg_coins WHERE pid = ?', [me.pid]);
  const amount = res.ok && res.rows[0] ? Math.max(0, Math.floor(Number(res.rows[0][0]) || 0)) : 0;
  if (amount <= 0) return 0;
  await sql('UPDATE tg_coins SET pending = 0, updated_at = ? WHERE pid = ?', [new Date().toISOString(), me.pid]);
  return amount;
}
