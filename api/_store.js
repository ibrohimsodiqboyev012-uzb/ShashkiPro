/**
 * Kichik baza qatlami — Turso (libSQL) HTTP API orqali, SDK kerak emas.
 *
 * Env: TURSO_DATABASE_URL, TURSO_AUTH_TOKEN. Ikkalasi bo'sh bo'lsa baza
 * o'chirilgan hisoblanadi va chaqiruvchi kod zaxira yo'lda ishlaydi
 * (masalan, izoh baribir Telegram'ga boradi).
 */

const clean = (v) => String(v ?? '').trim().replace(/^['"]+|['"]+$/g, '');

const urlBase = () =>
  clean(process.env.TURSO_DATABASE_URL)
    .replace(/^libsql:\/\//i, 'https://')
    .replace(/\/+$/, '');

const authToken = () => clean(process.env.TURSO_AUTH_TOKEN);

export function storeReady() {
  return Boolean(urlBase() && authToken());
}

function encode(value) {
  if (value === null || value === undefined) return { type: 'null' };
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? { type: 'integer', value: String(value) }
      : { type: 'float', value: String(value) };
  }
  return { type: 'text', value: String(value) };
}

function decode(cell) {
  if (!cell || cell.type === 'null') return null;
  if (cell.type === 'integer' || cell.type === 'float') return Number(cell.value);
  return cell.value;
}

/** Bitta SQL so'rov. Bazaga ulanmagan bo'lsa `{ ok: false }` qaytadi. */
export async function sql(query, args = []) {
  if (!storeReady()) return { ok: false, rows: [], error: 'no-store' };
  try {
    const res = await fetch(`${urlBase()}/v2/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${authToken()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requests: [
          { type: 'execute', stmt: { sql: query, args: args.map(encode) } },
          { type: 'close' },
        ],
      }),
    });
    const data = await res.json().catch(() => null);
    const first = data?.results?.[0];
    if (!res.ok || first?.type === 'error') {
      return { ok: false, rows: [], error: first?.error?.message ?? `http-${res.status}` };
    }
    const rows = (first?.response?.result?.rows ?? []).map((row) => row.map(decode));
    return { ok: true, rows, error: null };
  } catch (err) {
    return { ok: false, rows: [], error: String(err) };
  }
}

let schemaDone = false;

/** Jadval(lar)ni bir marta yaratadi. Xato bo'lsa keyingi so'rovda qayta urinadi. */
export async function ensureSchema() {
  if (schemaDone || !storeReady()) return schemaDone;
  const result = await sql(
    `CREATE TABLE IF NOT EXISTS feedback (
       id INTEGER PRIMARY KEY AUTOINCREMENT,
       user_id TEXT,
       user_name TEXT,
       username TEXT,
       message TEXT NOT NULL,
       contact TEXT,
       created_at DATETIME DEFAULT CURRENT_TIMESTAMP
     )`,
  );
  // Eski feedback jadvali bo'lsa, aniq yangi strukturaga ko'chiramiz.
  try {
    const info = await sql('PRAGMA table_info(feedback)');
    const cols = (info.rows ?? []).map((r) => String(r[1]));
    const required = ['id', 'user_id', 'user_name', 'username', 'message', 'contact', 'created_at'];
    const hasOld = cols.includes('text') || cols.includes('app') || cols.includes('tg_user') || cols.includes('ip');
    const missing = required.some((c) => !cols.includes(c));
    if (cols.length && (missing || hasOld)) {
      await sql('DROP TABLE IF EXISTS feedback_new');
      await sql(`CREATE TABLE feedback_new (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         user_id TEXT,
         user_name TEXT,
         username TEXT,
         message TEXT NOT NULL,
         contact TEXT,
         created_at DATETIME DEFAULT CURRENT_TIMESTAMP
       )`);
      const hasText = cols.includes('text');
      const hasTgUser = cols.includes('tg_user');
      await sql(`INSERT INTO feedback_new (user_id, user_name, username, message, contact, created_at)
        SELECT
          COALESCE(user_id, 'guest'),
          COALESCE(user_name, ${hasTgUser ? 'tg_user' : "'Foydalanuvchi'"}, 'Foydalanuvchi'),
          username,
          COALESCE(NULLIF(message, ''), ${hasText ? 'text' : "''"}, ''),
          contact,
          COALESCE(created_at, datetime('now'))
        FROM feedback`);
      await sql('DROP TABLE feedback');
      await sql('ALTER TABLE feedback_new RENAME TO feedback');
    }
  } catch {
    /* ignore */
  }
  const second = await sql(
    `CREATE TABLE IF NOT EXISTS promo_use (
       code TEXT NOT NULL,
       used_at TEXT NOT NULL,
       who TEXT
     )`,
  );
  schemaDone = result.ok && second.ok;
  return schemaDone;
}

let tgColumnDone = false;

/**
 * `pvp_ratings.telegram_id` ustunini qo'shadi (agar yo'q bo'lsa).
 *
 * Har bir Telegram akkaunt uchun jadvalda bitta qator bo'ladi — telefon ham,
 * kompyuter ham o'sha `telegram_id` ga tushadi. Mehmon qatorlari uchun bu
 * ustun `NULL` (SQLite'da bir nechta `NULL` ruxsat etiladi).
 */
export async function ensureTelegramId() {
  if (tgColumnDone || !storeReady()) return tgColumnDone;
  await sql('ALTER TABLE pvp_ratings ADD COLUMN telegram_id INTEGER');
  tgColumnDone = true;
  return true;
}

/**
 * Bir xil `telegram_id` ga ega dublikat qatorlarni birlashtiradi:
 * eng yuqori ELO (keyin eng ko'p partiya) saqlanadi, qolganlari o'chiriladi.
 */
export async function mergeDuplicateTelegramIds() {
  if (!storeReady()) return false;
  const res = await sql(
    'SELECT pid, telegram_id, elo, games, name, region FROM pvp_ratings WHERE telegram_id IS NOT NULL',
  );
  if (!res.ok) return false;
  const groups = new Map();
  for (const row of res.rows) {
    const tid = row[1];
    if (!groups.has(tid)) groups.set(tid, []);
    groups.get(tid).push(row);
  }
  for (const rows of groups.values()) {
    if (rows.length < 2) continue;
    let keeper = rows[0];
    for (const r of rows.slice(1)) {
      const rElo = Number(r[2]) || 0;
      const kElo = Number(keeper[2]) || 0;
      const rGames = Number(r[3]) || 0;
      const kGames = Number(keeper[3]) || 0;
      if (rElo > kElo || (rElo === kElo && rGames > kGames)) keeper = r;
    }
    // Nom/hududni to'ldirish (keeper'da bo'sh bo'lsa boshqasidan).
    for (const r of rows) {
      if (r[0] === keeper[0]) continue;
      if ((!keeper[4] && r[4]) || (!keeper[5] && r[5])) {
        // faqat keeper qatorini yangilash uchun qiymatlarni olamiz
      }
      await sql('DELETE FROM pvp_ratings WHERE pid = ?', [r[0]]);
    }
    // keeper nom/hududini yangilash (agar bo'sh bo'lsa).
    const name = keeper[4] || rows.find((r) => r[4])?.[4] || null;
    const region = keeper[5] || rows.find((r) => r[5])?.[5] || null;
    await sql('UPDATE pvp_ratings SET name = COALESCE(name, ?), region = COALESCE(region, ?) WHERE pid = ?', [
      name,
      region,
      keeper[0],
    ]);
  }
  return true;
}

/**
 * `telegram_id` ga UNIQUE indeks qo'yadi (DB darajasida himoya).
 * Dublikatlar avval birlashtiriladi.
 */
export async function ensureTelegramIdUnique() {
  if (!storeReady()) return false;
  await mergeDuplicateTelegramIds();
  await sql('CREATE UNIQUE INDEX IF NOT EXISTS pvp_ratings_telegram_id ON pvp_ratings (telegram_id)');
  return true;
}

/**
 * Oddiy limit: bir jarayon ichida (Vercel instance) hisoblanadi.
 * Aniq kafolat emas, lekin tasodifiy spamni to'xtatadi.
 */
const buckets = new Map();

export function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 500) {
    for (const [k, list] of buckets) {
      if (!list.some((t) => now - t < windowMs)) buckets.delete(k);
    }
  }
  return hits.length <= max;
}

/** So'rov tanasini JSON sifatida o'qiydi (string yoki obyekt). */
export function readJson(req, limit = 20000) {
  const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
  if (raw.length > limit) return null;
  try {
    const parsed = typeof req.body === 'string' ? JSON.parse(raw) : req.body;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return null;
  }
}

export function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  const first = Array.isArray(forwarded) ? forwarded[0] : (forwarded ?? '');
  return String(first).split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
}
