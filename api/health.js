/**
 * Baza holatini tekshirish (auth kerak emas) — diagnostika uchun.
 * GET /api/health -> { ok, storeReady, env: {url, token}, dbError, probe }
 */
import { sql, storeReady } from './_store.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const url = (process.env.TURSO_DATABASE_URL || '').trim();
  const token = (process.env.TURSO_AUTH_TOKEN || '').trim();
  const env = { url: Boolean(url), token: Boolean(token) };

  if (!storeReady()) {
    return res.status(200).json({
      ok: false,
      storeReady: false,
      env,
      dbError: !url ? 'TURSO_DATABASE_URL yo‘q' : !token ? 'TURSO_AUTH_TOKEN yo‘q' : 'env yo‘q',
      probe: null,
    });
  }

  const probe = await sql('SELECT 1');
  return res.status(200).json({
    ok: probe.ok,
    storeReady: true,
    env,
    dbError: probe.ok ? null : (probe.error || 'so‘rov xato'),
    probe: probe.ok ? 'ok' : (probe.error || 'xato'),
  });
}
