/**
 * Admin panel API — faqat admin Telegram id'si uchun.
 *
 * POST /api/admin  { action, initData, ... }
 *   action: "list"   -> { ok, codes }
 *   action: "create" -> { kind: "pro" | "discount", days, percent, maxUses,
 *                         expiresInDays, code? }
 *   action: "toggle" -> { code, active }
 *   action: "delete" -> { code }
 *
 * Admin kim: `initData` imzosi tekshiriladi va id `ADMIN_IDS` (default
 * 9092651308) ichida bo'lishi kerak. Boshqa hech kim panelni ocholmaydi.
 */
import { isAdmin } from './_codes.js';
import { createCode, dbLastError, deleteCode, listCodes, normalizeCode, setCodeActive } from './_codes.js';
import { grantUntil, premiumUntil } from './_premium.js';
import { creditCoins } from './_referral.js';
import { clientIp, ensureSchema, rateLimit, readJson, sql, storeReady } from './_store.js';
import { createTournament, listTournaments } from './_tournament.js';
import { verifyInitData } from './_tg.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'method' });
  }

  const body = readJson(req, 4000);
  if (!body) return res.status(400).json({ ok: false, error: 'bad-json' });

  const verified = body.initData ? verifyInitData(String(body.initData)) : null;
  const user = verified?.user ?? null;
  const localDev = !process.env.VERCEL && process.env.NODE_ENV !== 'production';
  if (!user && localDev) {
    // Lokal sinov: `npm run dev` da Telegram imzosi yo'q — faqat shu mashinada.
    return handleAction(req, res, body, { id: 'local', username: 'local-dev' });
  }
  if (!user || !isAdmin(user.id)) {
    return res.status(403).json({ ok: false, error: 'forbidden', message: 'Bu panel faqat admin uchun.' });
  }

  return handleAction(req, res, body, user);
}

async function handleAction(req, res, body, user) {

  if (!rateLimit(`admin:${clientIp(req)}`, 120, 60 * 60 * 1000)) {
    return res.status(429).json({ ok: false, error: 'busy', message: 'Juda ko‘p so‘rov.' });
  }

  const who = user.username ? `@${user.username}` : `id:${user.id}`;
  const action = String(body.action ?? 'list').trim();

  if (action === 'list') {
    const codes = await listCodes();
    const ready = storeReady();
    const tursoKeys = Object.keys(process.env).filter((k) => k.toUpperCase().includes('TURSO'));
    console.log('admin env tursoKeys:', tursoKeys, 'ready:', ready);
    let dbErr = ready ? dbLastError() : (dbLastError() || 'TURSO_DATABASE_URL yoki TURSO_AUTH_TOKEN yo‘q');
    // Qo'shimcha tekshiruv: real so'rov yuborish.
    if (ready && !dbErr) {
      const probe = await sql('SELECT 1');
      if (!probe.ok) dbErr = probe.error || 'baza so‘rovi xato';
    }
    const envInfo = { url: Boolean((process.env.TURSO_DATABASE_URL || '').trim()), token: Boolean((process.env.TURSO_AUTH_TOKEN || '').trim()) };
    return res.status(200).json({ ok: true, codes, storeReady: ready && !dbErr, dbError: dbErr, envInfo, tursoKeys, v: '2' });
  }

  if (action === 'create') {
    const result = await createCode({
      kind: body.kind === 'discount' ? 'discount' : 'pro',
      days: body.days,
      percent: body.percent,
      maxUses: body.maxUses,
      expiresInDays: body.expiresInDays,
      createdBy: who,
      code: normalizeCode(body.code),
    });
    if (!result.ok) {
      const message =
        result.error === 'exists' ? 'Bunday kod allaqachon bor.' : 'Kod yaratilmadi. Qayta urinib ko‘ring.';
      return res.status(400).json({ ok: false, error: result.error, message });
    }
    return res.status(200).json({ ok: true, code: result.code });
  }

  if (action === 'toggle') {
    const done = await setCodeActive(body.code, Boolean(body.active));
    if (!done) return res.status(404).json({ ok: false, error: 'not-found' });
    return res.status(200).json({ ok: true });
  }

  if (action === 'delete') {
    const done = await deleteCode(body.code);
    if (!done) return res.status(404).json({ ok: false, error: 'not-found' });
    return res.status(200).json({ ok: true });
  }

  if (action === 'quick-grant-coins' || action === 'quick-grant-premium') {
    const target = await resolveTarget(body.target);
    if (!target.id) {
      return res.status(400).json({ ok: false, error: 'target', message: target.error });
    }
    if (action === 'quick-grant-coins') {
      const amount = Math.floor(Number(body.amount) || 0);
      if (!Number.isFinite(amount) || amount < 1 || amount > 100000) {
        return res.status(400).json({
          ok: false,
          error: 'amount',
          message: 'Valyuta miqdori 1 dan 100000 gacha bo‘lishi kerak.',
        });
      }
      const done = await creditCoins(`tg:${target.id}`, amount);
      if (!done) {
        return res.status(500).json({ ok: false, error: 'db', message: 'Valyutani yozib bo‘lmadi.' });
      }
      return res.status(200).json({
        ok: true,
        targetId: target.id,
        message: `${amount.toLocaleString()} valyuta ${target.label} ga qo‘shildi.`,
      });
    }
    const days = Math.floor(Number(body.days) || 0);
    if (!Number.isFinite(days) || days < 1 || days > 3650) {
      return res.status(400).json({
        ok: false,
        error: 'days',
        message: 'PREMIUM muddati 1 dan 3650 kungacha bo‘lishi kerak.',
      });
    }
    const key = `tg:${target.id}`;
    const current = await premiumUntil(key);
    const base = Math.max(Date.now(), current || 0);
    const until = base + days * 86_400_000;
    const saved = await grantUntil(key, until);
    if (!saved) {
      return res.status(500).json({ ok: false, error: 'db', message: 'PREMIUM ni yozib bo‘lmadi.' });
    }
    return res.status(200).json({
      ok: true,
      targetId: target.id,
      until,
      message: `${days} kunlik PREMIUM ${target.label} ga berildi.`,
    });
  }

  if (action === 'tournaments') {
    return res.status(200).json({ ok: true, tournaments: await listTournaments(20) });
  }

  if (action === 'tournament-create') {
    const result = await createTournament({
      name: body.name,
      startsAt: body.startsAt,
      durationMin: body.durationMin,
      prizeElo: body.prizeElo,
      prizeTitle: body.prizeTitle,
      createdBy: who,
    });
    if (!result.ok) {
      return res.status(400).json({ ok: false, error: result.error, message: result.message });
    }
    return res.status(200).json({ ok: true, tournament: result.tournament });
  }

  if (action === 'feedback') {
    if (!storeReady()) return res.status(200).json({ ok: true, items: [], dbError: 'TURSO ulanmagan' });
    await ensureSchema();
    const result = await sql(
      'SELECT id, created_at, user_name, username, message, contact FROM feedback ORDER BY id DESC LIMIT 50',
    );
    if (!result.ok) {
      return res.status(200).json({ ok: true, items: [], dbError: result.error ?? 'so‘rov xato' });
    }
    const items = result.rows.map(([id, createdAt, userName, username, message, contact]) => ({
      id,
      createdAt,
      text: message,
      userName,
      username,
      contact,
      app: null,
      tgUser: userName || (username ? `@${username}` : null) || 'Mehmon',
    }));
    return res.status(200).json({ ok: true, items });
  }

  return res.status(400).json({ ok: false, error: 'action' });
}

/** Tezkor berish uchun nishon: Telegram ID yoki @username. */
async function resolveTarget(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { id: null, error: 'Telegram ID yoki @username kiriting.' };
  const numeric = text.replace(/^tg:/i, '').trim();
  if (/^\d{1,20}$/.test(numeric)) {
    return { id: numeric, label: `ID ${numeric}`, error: null };
  }
  const username = text.replace(/^@+/, '').trim();
  if (!/^[A-Za-z0-9_]{3,32}$/.test(username)) {
    return { id: null, label: '', error: 'Telegram ID yoki @username noto‘g‘ri.' };
  }
  await sql(
    `CREATE TABLE IF NOT EXISTS tg_users (
       user_id TEXT PRIMARY KEY,
       name TEXT,
       username TEXT,
       updated_at TEXT
     )`,
  );
  const res = await sql(
    'SELECT user_id FROM tg_users WHERE lower(username) = lower(?) ORDER BY updated_at DESC LIMIT 1',
    [username],
  );
  if (res.ok && res.rows[0]) {
    return { id: String(res.rows[0][0]), label: `@${username}`, error: null };
  }
  return {
    id: null,
    label: '',
    error: `@${username} topilmadi. Telegram ID kiriting yoki foydalanuvchi botdan ro‘yxatdan o‘tsin.`,
  };
}
