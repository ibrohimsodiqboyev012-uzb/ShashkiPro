/**
 * Foydalanuvchi izohi.
 *
 * POST /api/feedback  { text, contact?, name?, username?, userId?, app?, initData? }
 *   - avval Turso `feedback` jadvaliga saqlanadi
 *   - keyin adminga Telegram Bot API orqali yuboriladi (xato bo'lsa ham foydalanuvchiga xato bermaydi)
 *
 * GET /api/feedback  (x-admin-key: FEEDBACK_ADMIN_KEY)
 *   - oxirgi 50 izohni qaytaradi
 */
import { tgCall, verifyInitData } from './_tg.js';
import { clientIp, ensureSchema, rateLimit, readJson, sql, storeReady } from './_store.js';

const MIN_LEN = 5;
const MAX_LEN = 1500;
const ADMIN_CHAT_ID = '9092651308';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET') return listFeedback(req, res);
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'method' });
  }

  const body = readJson(req);
  if (!body) return res.status(400).json({ ok: false, error: 'bad-json' });

  const text = String(body.text ?? '').trim().slice(0, MAX_LEN);
  if (text.length < MIN_LEN) {
    return res.status(400).json({ ok: false, error: 'short', message: 'Izoh juda qisqa.' });
  }

  const ip = clientIp(req);
  if (!rateLimit(`feedback:${ip}`, 6, 10 * 60 * 1000)) {
    return res.status(429).json({ ok: false, error: 'busy', message: 'Birozdan so‘ng qayta yuboring.' });
  }

  const contact = String(body.contact ?? '').trim().slice(0, 120) || 'unknown';
  const app = String(body.app ?? '').trim().slice(0, 60) || null;

  const verified = body.initData ? verifyInitData(String(body.initData)) : null;
  const user = verified?.user ?? null;
  const tgName = user ? [user.first_name, user.last_name].filter(Boolean).join(' ').trim() : '';
  const typedName = String(body.name ?? '').trim().slice(0, 40) || null;
  const displayName = tgName || typedName || 'unknown';
  const handle = user?.username ? `@${user.username}` : (body.username ? `@${String(body.username).replace(/^@/, '')}` : null);
  const username = user?.username ?? (body.username ? String(body.username).replace(/^@/, '') : 'unknown');
  const tgId = user?.id ? String(user.id) : (body.userId ? String(body.userId) : 'unknown');
  const who = `${displayName}${handle ? ` (${handle})` : ''}${tgId ? ` [id ${tgId}]` : ''}`;

  const lines = [
    '💬 Yangi izoh — Shashki Pro',
    '',
    `👤 Kim: ${displayName}${handle ? ` — ${handle}` : ''}`,
    tgId ? `🆔 Telegram id: ${tgId}` : null,
    '',
    '📝 Nima kerak:',
    text,
    '',
    contact ? `📞 Aloqa: ${contact}` : null,
    app ? `📱 Ilova: ${app}` : null,
    `🕒 Vaqt: ${new Date().toISOString()}`,
  ].filter((line) => line !== null);

  // 1. Avval bazaga saqlaymiz.
  let saved = false;
  let storeError = null;
  if (storeReady()) {
    try {
      await Promise.race([ensureSchema(), new Promise((resolve) => setTimeout(resolve, 5000))]);
      const stored = await Promise.race([
        sql(
          'INSERT INTO feedback (user_id, user_name, username, message, contact, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          [tgId, displayName, username, text, contact, new Date().toISOString()],
        ),
        new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: 'timeout' }), 5000)),
      ]);
      saved = stored.ok;
      if (!stored.ok) storeError = stored.error ?? null;
    } catch (err) {
      storeError = err && err.message ? err.message : String(err);
    }
  }

  // 2. Telegram'ga yuboramiz; xato bo'lsa ham davom etamiz.
  let delivered = false;
  let tgError = null;
  try {
    const chatId = (process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim() || ADMIN_CHAT_ID;
    const sent = await Promise.race([
      tgCall('sendMessage', {
        chat_id: chatId,
        text: lines.join('\n'),
        disable_web_page_preview: true,
      }),
      new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: 'timeout' }), 5000)),
    ]);
    delivered = Boolean(sent.ok);
    if (!sent.ok) tgError = sent.error ?? null;
  } catch (err) {
    tgError = err && err.message ? err.message : String(err);
    console.error('feedback telegram notify:', tgError);
  }

  // Foydalanuvchiga xato bermaymiz, agar izoh bazaga saqlangan bo'lsa.
  if (saved || delivered) {
    return res.status(200).json({ success: true, ok: true, saved, delivered });
  }

  return res.status(503).json({
    ok: false,
    error: 'no-sink',
    message: 'Izoh yuborilmadi: serverda qabul qilish joyi sozlanmagan.',
    detail: tgError ?? storeError ?? null,
  });
}

async function listFeedback(req, res) {
  const key = process.env.FEEDBACK_ADMIN_KEY;
  if (!key) return res.status(503).json({ ok: false, error: 'no-key' });
  if (String(req.headers['x-admin-key'] ?? '') !== key) {
    return res.status(403).json({ ok: false, error: 'forbidden' });
  }
  if (!storeReady()) return res.status(503).json({ ok: false, error: 'no-store' });
  await ensureSchema();
  const result = await sql(
    'SELECT id, created_at, user_name, username, message, contact FROM feedback ORDER BY id DESC LIMIT 50',
  );
  if (!result.ok) return res.status(500).json({ ok: false, error: result.error });
  const items = result.rows.map(([id, createdAt, userName, username, message, contact]) => ({
    id,
    createdAt,
    text: message,
    userName,
    username,
    contact,
    tgUser: userName || (username ? `@${username}` : null) || 'Mehmon',
    app: null,
  }));
  return res.status(200).json({ ok: true, items });
}
