/**
 * Promokod tekshiruvi (Pro ochadigan kodlar).
 *
 * POST /api/promo  { code, initData? }  ->  { ok: true, code, days, left? }
 *
 * Kodlar ikki joydan olinadi:
 *   1. Admin panelda yaratilgan kodlar (baza: `promo_codes`).
 *   2. Env: PROMO_CODES="SALOM2026:30:100,UZ14:14" — zaxira yo'l.
 *      CODE:kun[:limit]  — limit bo'sh bo'lsa kod cheksiz.
 *
 * Chegirma kodlari admin panelda yaratiladi; to'lov endi admin orqali.
 */
import { codeState, dbLastError, normalizeCode, redeemProCode, stateMessage } from './_codes.js';
import { grantPremium, premiumKey } from './_premium.js';
import { verifyInitData } from './_tg.js';
import { clientIp, ensureSchema, rateLimit, readJson, sql, storeReady } from './_store.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method' });
  }
  try {
  const body = readJson(req, 4000);
  if (!body) return res.status(400).json({ ok: false, error: 'bad-json' });

  const code = normalizeCode(body.code);
  if (!code) return res.status(400).json({ ok: false, error: 'empty' });

  if (!rateLimit(`promo:${clientIp(req)}`, 20, 60 * 60 * 1000)) {
    return res.status(429).json({ ok: false, error: 'busy', message: 'Juda ko‘p urinish. Keyinroq urinib ko‘ring.' });
  }

  const verified = body.initData ? verifyInitData(String(body.initData)) : null;
  const who = verified?.user
    ? verified.user.username
      ? `@${verified.user.username}`
      : `id:${verified.user.id}`
    : (premiumKey(body)?.who ?? null);

  // 1. Admin panelda yaratilgan kod.
  const own = await redeemProCode(code);
  if (own.ok) {
    await grantPremium(body, own.days);
    await logUse(code, who);
    return res.status(200).json({ ok: true, code, days: own.days, left: own.left ?? null, source: 'panel' });
  }
  if (own.error === 'discount') {
    return res.status(409).json({
      ok: false,
      error: 'discount',
      message: 'Bu chegirma kodi. Uni Premium bo‘limida ishlating.',
    });
  }
  if (own.error && own.error !== 'not-found') {
    return res.status(409).json({ ok: false, error: own.error, message: stateMessage(own.error) });
  }

  // 2. Env'dagi kodlar.
  const entry = parseCodes(process.env.PROMO_CODES).find((item) => item.code === code);
  if (!entry) {
    return res.status(404).json({ ok: false, error: 'not-found', message: 'Bunday kod topilmadi.' });
  }

  let left = null;
  if (entry.max && storeReady()) {
    await ensureSchema();
    const used = await sql('SELECT COUNT(*) FROM promo_use WHERE code = ?', [entry.code]);
    const count = used.ok ? Number(used.rows[0]?.[0] ?? 0) : 0;
    left = Math.max(0, entry.max - count);
    if (left <= 0) {
      return res.status(409).json({ ok: false, error: 'exhausted', message: 'Kod ishlatilib bo‘lingan.' });
    }
  }

  await grantPremium(body, entry.days);
  await logUse(entry.code, who);
  return res.status(200).json({ ok: true, code: entry.code, days: entry.days, left, source: 'env' });
  } catch (err) {
    const msg = (err && err.message) ? err.message : String(err);
    console.error('promo error:', msg);
    // Baza ulanmagan bo'lsa aniq sababni ko'rsatish.
    const dbErr = dbLastError();
    return res.status(500).json({ ok: false, error: 'server', message: dbErr ? `Baza: ${dbErr}` : msg });
  }
}

/** Ishlatilgan kodni jurnalga yozadi (baza bo'lsa). */
async function logUse(code, who) {
  if (!storeReady()) return;
  await ensureSchema();
  await sql('INSERT INTO promo_use (code, used_at, who) VALUES (?, ?, ?)', [
    code,
    new Date().toISOString(),
    who,
  ]);
}

/** "CODE:30:100,CODE2:14" -> [{ code, days, max }] */
function parseCodes(raw) {
  if (!raw) return [];
  return raw
    .split(',')
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => {
      const [code, days, max] = chunk.split(':').map((part) => part.trim());
      return {
        code: (code || '').toUpperCase(),
        days: Math.max(1, Math.min(3650, Number(days) || 30)),
        max: Number(max) > 0 ? Number(max) : 0,
      };
    })
    .filter((item) => item.code);
}

export { codeState };
