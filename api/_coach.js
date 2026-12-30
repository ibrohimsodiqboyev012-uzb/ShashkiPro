/**
 * POST /api/coach — Ustoz AI uchun yagona (yashirin kalitli) endpoint.
 *
 * Vercel → Settings → Environment Variables da qo‘yiladi:
 *   GEMINI_API_KEY   (majburiy)
 *   GEMINI_MODEL     (ixtiyoriy, standart: gemini-3.5-flash)
 *   GROQ_API_KEY     (ixtiyoriy: Gemini ishlamasa zaxira provayder)
 *   GROQ_MODEL / GROQ_VISION_MODEL  (ixtiyoriy, Groq modellari)
 *   COACH_FALLBACK=0 (zaxira provayderni o‘chirish)
 *   COACH_ALLOWED_ORIGINS  (ixtiyoriy, vergul bilan; .apk kabi boshqa originlar)
 *   COACH_RATE_LIMIT, COACH_CACHE_TTL_MS, COACH_CACHE_MAX  (ixtiyoriy)
 *
 * GET /api/coach — chat holati (kalit, model nomi). Kalitning o‘zi qaytmaydi.
 */
import { checkRate, coachChat, coachStatus } from './_coachCore.js';
import { coachAccess } from './_coachAccess.js';

const DEFAULT_ORIGINS = ['https://localhost', 'capacitor://localhost', 'http://localhost', 'http://127.0.0.1'];

function applyCors(req, res) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const configured = String(process.env.COACH_ALLOWED_ORIGINS || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const allowed = configured.length ? configured : DEFAULT_ORIGINS;
  if (allowed.includes('*') || allowed.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
    return true;
  }
  // same-origin so‘rovlarda Origin bo‘lmaydi; boshqa saytdagi preflight’ni rad etamiz
  return req.method !== 'OPTIONS';
}

function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '');
  return forwarded.split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
}

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body || '{}');
    } catch {
      return null;
    }
  }
  return null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!applyCors(req, res)) {
    res.status(403).json({ error: 'Origin ruxsat etilmagan.', code: 'forbidden' });
    return;
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method === 'GET') {
    res.status(200).json(coachStatus(process.env));
    return;
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    res.status(405).json({ error: 'Faqat POST.', code: 'method' });
    return;
  }

  if (!checkRate(clientIp(req), process.env)) {
    res.status(429).json({
      error: 'AI Ustoz hozir band, birozdan so‘ng qayta urinib ko‘ring.',
      code: 'busy',
      retryAfter: 60,
    });
    return;
  }

  const payload = readBody(req);
  if (!payload) {
    res.status(400).json({ error: 'JSON tanasi noto‘g‘ri.', code: 'bad-request' });
    return;
  }

  // PREMIUM — cheksiz. Bepul foydalanuvchi — kuniga 1 ta tahlil.
  const access = await coachAccess(payload);
  if (!access.allowed) {
    if (access.code === 'daily-limit') {
      res.status(403).json({
        error: 'Bugungi bepul tahlil tugadi. Tanga evaziga qo‘shimcha tahlil oching yoki PREMIUM oling.',
        code: 'daily-limit',
        isPremium: false,
        dailyLimit: access.quota?.limit ?? 1,
        used: access.quota?.used ?? 1,
      });
      return;
    }
    res.status(403).json({
      error: 'Bu funksiya PREMIUM obunasiga kiradi.',
      code: 'premium',
      isPremium: false,
    });
    return;
  }

  const result = await coachChat(payload, process.env);
  res.setHeader('X-Coach-Cache', result.cached ? 'hit' : 'miss');
  if (result.provider) res.setHeader('X-Coach-Provider', result.provider);
  res.status(result.status).json(result.body);
}
