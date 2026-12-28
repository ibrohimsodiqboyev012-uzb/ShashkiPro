/**
 * Promokodlar: Pro ochadigan (kun) va chegirma beradigan (%) kodlar.
 *
 * Admin panel (`api/admin.js`) kod yaratadi va o'chiradi. Kodlar bazada
 * (TURSO_*) turadi; baza bo'lmasa xotirada saqlanadi — o'sha server nusxasi
 * ishlaguncha amal qiladi.
 *
 * Env:
 *   ADMIN_IDS  — admin Telegram id lari, vergul bilan (doim 9092651308 ham admin)
 */
import crypto from 'node:crypto';
import { ensureSchema, sql, storeReady } from './_store.js';

/** Doimiy admin: shu odam panelni ko'radi. */
const DEFAULT_ADMINS = ['9092651308'];

const COLS =
  'code, kind, days, percent, max_uses, used, expires_at, active, created_by, created_at';

const mem = new Map();
let schemaDone = false;
let lastDbError = null;

export function dbLastError() {
  return lastDbError;
}

/** Doimiy standart kodlar (baza bo'lsa ham, bo'lmasa ham ishlaydi). */
const DEFAULT_CODES = [
  {
    code: 'CHECKERSGO2026',
    kind: 'pro',
    days: 7,
    percent: null,
    maxUses: 0,
    used: 0,
    expiresAt: null,
    active: true,
    createdBy: 'system',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

// Xotiraga standart kodlarni yuklash (har bir instance uchun).
for (const c of DEFAULT_CODES) {
  if (!mem.has(c.code)) mem.set(c.code, { ...c });
}

export function adminIds() {
  const raw = (process.env.ADMIN_IDS || '').trim();
  const extra = raw ? raw.split(',') : [];
  return [...new Set([...DEFAULT_ADMINS, ...extra].map((id) => id.trim()).filter(Boolean))];
}

export function isAdmin(id) {
  if (id === null || id === undefined) return false;
  return adminIds().includes(String(id));
}

async function db() {
  if (!storeReady()) {
    lastDbError = 'TURSO_DATABASE_URL yoki TURSO_AUTH_TOKEN yo‘q';
    return false;
  }
  if (schemaDone) return true;
  await ensureSchema();
  const res = await sql(
    `CREATE TABLE IF NOT EXISTS promo_codes (
       code TEXT PRIMARY KEY,
       kind TEXT NOT NULL,
       days INTEGER,
       percent INTEGER,
       max_uses INTEGER NOT NULL,
       used INTEGER NOT NULL,
       expires_at TEXT,
       active INTEGER NOT NULL,
       created_by TEXT,
       created_at TEXT NOT NULL
     )`,
  );
  if (!res.ok) {
    lastDbError = res.error || 'baza xatosi';
    return false;
  }
  schemaDone = true;
  lastDbError = null;
  for (const c of DEFAULT_CODES) {
    await sql(
      `INSERT OR IGNORE INTO promo_codes (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [c.code, c.kind, c.days, c.percent, c.maxUses, c.used, c.expiresAt, 1, c.createdBy, c.createdAt],
    );
  }
  return true;
}

const fromRow = ([code, kind, days, percent, maxUses, used, expiresAt, active, createdBy, createdAt]) => ({
  code,
  kind,
  days: days === null ? null : Number(days),
  percent: percent === null ? null : Number(percent),
  maxUses: Number(maxUses ?? 0),
  used: Number(used ?? 0),
  expiresAt: expiresAt ?? null,
  active: Number(active ?? 1) === 1,
  createdBy: createdBy ?? null,
  createdAt,
});

export function normalizeCode(raw) {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

/** Kod holati: `ok` | `off` | `expired` | `used-up`. */
export function codeState(row) {
  if (!row) return 'missing';
  if (!row.active) return 'off';
  if (row.expiresAt && Date.parse(row.expiresAt) <= Date.now()) return 'expired';
  if (row.maxUses > 0 && row.used >= row.maxUses) return 'used-up';
  return 'ok';
}

export function stateMessage(state) {
  if (state === 'missing') return 'Bunday kod topilmadi.';
  if (state === 'off') return 'Bu kod o‘chirilgan.';
  if (state === 'expired') return 'Kod muddati tugagan.';
  if (state === 'used-up') return 'Limit to‘lgan.';
  return 'Bunday kod topilmadi.';
}

export function usesLeft(row) {
  if (!row || !row.maxUses) return null;
  return Math.max(0, row.maxUses - row.used);
}

export async function listCodes() {
  if (await db()) {
    const res = await sql(`SELECT ${COLS} FROM promo_codes ORDER BY created_at DESC LIMIT 200`);
    return res.ok ? res.rows.map(fromRow) : [];
  }
  return [...mem.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getCode(raw) {
  const code = normalizeCode(raw);
  if (!code) return null;
  if (await db()) {
    const res = await sql(`SELECT ${COLS} FROM promo_codes WHERE code = ?`, [code]);
    return res.ok && res.rows[0] ? fromRow(res.rows[0]) : null;
  }
  return mem.get(code) ?? null;
}

export async function createCode({ kind, days, percent, maxUses, expiresInDays, createdBy, code }) {
  const type = kind === 'discount' ? 'discount' : 'pro';
  const row = {
    code: normalizeCode(code) || randomCode(),
    kind: type,
    days: type === 'pro' ? Math.max(1, Math.min(3650, Number(days) || 30)) : null,
    percent: type === 'discount' ? Math.max(1, Math.min(90, Number(percent) || 10)) : null,
    maxUses: Math.max(0, Math.min(1_000_000, Number(maxUses) || 0)),
    used: 0,
    expiresAt:
      Number(expiresInDays) > 0
        ? new Date(Date.now() + Math.min(3650, Number(expiresInDays)) * 86_400_000).toISOString()
        : null,
    active: true,
    createdBy: createdBy ?? null,
    createdAt: new Date().toISOString(),
  };

  if (await getCode(row.code)) return { ok: false, error: 'exists' };

  if (await db()) {
    const res = await sql(`INSERT INTO promo_codes (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
      row.code,
      row.kind,
      row.days,
      row.percent,
      row.maxUses,
      row.used,
      row.expiresAt,
      1,
      row.createdBy,
      row.createdAt,
    ]);
    if (!res.ok) return { ok: false, error: res.error };
  } else {
    mem.set(row.code, row);
  }
  return { ok: true, code: row };
}

export async function setCodeActive(raw, active) {
  const row = await getCode(raw);
  if (!row) return false;
  if (await db()) {
    const res = await sql('UPDATE promo_codes SET active = ? WHERE code = ?', [active ? 1 : 0, row.code]);
    return res.ok;
  }
  mem.set(row.code, { ...row, active: Boolean(active) });
  return true;
}

export async function deleteCode(raw) {
  const row = await getCode(raw);
  if (!row) return false;
  if (await db()) {
    const res = await sql('DELETE FROM promo_codes WHERE code = ?', [row.code]);
    return res.ok;
  }
  return mem.delete(row.code);
}

/** Pro kodni ishlatadi: holatni tekshiradi va hisobni oshiradi. */
export async function redeemProCode(raw) {
  const row = await getCode(raw);
  if (!row) return { ok: false, error: 'not-found' };
  if (row.kind !== 'pro') return { ok: false, error: 'discount' };
  const state = codeState(row);
  if (state !== 'ok') return { ok: false, error: state };
  await bumpUsed(row.code);
  return { ok: true, days: row.days ?? 30, left: usesLeft({ ...row, used: row.used + 1 }) };
}

/** Chegirma kodini tekshiradi (hisobni oshirmaydi). */
export async function checkDiscount(raw) {
  const row = await getCode(raw);
  if (!row) return { ok: false, error: 'not-found' };
  if (row.kind !== 'discount') return { ok: false, error: 'not-discount' };
  const state = codeState(row);
  if (state !== 'ok') return { ok: false, error: state };
  return { ok: true, percent: row.percent ?? 10, code: row.code };
}

/** Chegirma kodini sarflaydi (buyurtma yaratilgandan keyin). */
export async function useDiscount(raw) {
  const row = await getCode(raw);
  if (!row) return false;
  await bumpUsed(row.code);
  return true;
}

async function bumpUsed(code) {
  if (await db()) {
    await sql('UPDATE promo_codes SET used = used + 1 WHERE code = ?', [code]);
    return;
  }
  const row = mem.get(code);
  if (row) mem.set(code, { ...row, used: row.used + 1 });
}

/** Tasodifiy kod: PRM-XXXXXX ko'rinishida. */
export function randomCode(prefix = 'PRM') {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  const bytes = crypto.randomBytes(6);
  for (const byte of bytes) out += alphabet[byte % alphabet.length];
  return `${prefix}-${out}`;
}
