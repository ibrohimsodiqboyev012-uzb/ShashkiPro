/**
 * Ustoz AI — server yadrosi.
 *
 * Bu fayl `api/coach.js` (Vercel), `vite.config.ts` (dev proksisi) va
 * `electron/main.cjs` (ilova ichidagi lokal server) uchun umumiy mantiq:
 *
 *   - kalit faqat `process.env.GEMINI_API_KEY` dan olinadi, javobda hech qachon
 *     qaytarilmaydi;
 *   - bir xil pozitsiya/rasm uchun javob xotirada keshlanadi;
 *   - bir vaqtda kelgan bir xil so‘rovlar bitta upstream chaqiruvga qo‘shiladi;
 *   - 429 (band) holatida foydalanuvchiga tushunarli xabar qaytadi;
 *   - IP bo‘yicha daqiqalik limit kalitni suiiste’moldan himoya qiladi;
 *   - Gemini sekin/429/5xx bersa, so‘rov zaxira provayderga (Groq) o‘tadi:
 *     `GROQ_API_KEY` bo‘lsa ishlaydi, `COACH_FALLBACK=0` bilan o‘chiriladi.
 *
 * Fayl nomi `_` bilan boshlanadi: Vercel uni alohida endpoint qilib chiqarmaydi.
 */
import { createHash } from 'node:crypto';

export const BUSY_MESSAGE = 'AI Ustoz hozir band, birozdan so‘ng qayta urinib ko‘ring.';
export const NO_KEY_MESSAGE = 'AI Ustoz serverda hali sozlanmagan.';

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/openai';
const DEFAULT_MODEL = 'gemini-3.5-flash';

/** Zaxira provayder: Gemini sekin/429/uzilish bersa, so‘rov shu yerga o‘tadi. */
const GROQ_BASE = 'https://api.groq.com/openai/v1';
const GROQ_DEFAULT_MODEL = 'openai/gpt-oss-120b';
/** Rasmni (doskani) ko‘ra oladigan Groq modeli — matn modellari rasmni rad etadi. */
const GROQ_DEFAULT_VISION_MODEL = 'qwen/qwen3.8-27b';
/** Vercel so‘rov tanasini ~4.5 MB bilan cheklaydi; matn uzunligi bo‘yicha erta to‘xtaymiz. */
const MAX_MESSAGES_CHARS = 3_600_000;
/** Gemini javobi 25–40 s kutishi mumkin (o‘lchandi). Vercel limiti 60 s;
 *  shuning uchun umumiy budjet 55 s: Gemini'ga 35 s, Groq'ga qolgani. */
const UPSTREAM_TIMEOUT_MS = 55_000;
const TOTAL_BUDGET_MS = 55_000;
const PRIMARY_TIMEOUT_MS = 35_000;
const BACKUP_TIMEOUT_MS = 18_000;

/** key -> { body, at } */
const cache = new Map();
/** key -> Promise (bir vaqtda bir xil so‘rov) */
const inflight = new Map();
/** ip -> { count, reset } */
const rate = new Map();

const num = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
};

export function coachConfig(env = process.env) {
  const key = String(env.GEMINI_API_KEY || '').trim();
  if (!key) return null;
  return {
    baseUrl: String(env.COACH_BASE_URL || GEMINI_BASE).replace(/\/+$/, ''),
    model: String(env.GEMINI_MODEL || env.CHAT_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL,
    /** Gemini 3.x o‘ylashga token sarflaydi: `low` bilan oddiy so‘rov 3–16 s,
     *  rasm bilan 20–120 s. `minimal` rasmni ham 45 s limitga sig‘diradi. */
    reasoning: String(env.GEMINI_REASONING_EFFORT ?? 'minimal').trim(),
    key,
  };
}

export function groqConfig(env = process.env) {
  const key = String(env.GROQ_API_KEY || '').trim();
  if (!key || env.COACH_FALLBACK === '0') return null;
  return {
    baseUrl: String(env.GROQ_BASE_URL || GROQ_BASE).replace(/\/+$/, ''),
    model: String(env.GROQ_MODEL || GROQ_DEFAULT_MODEL).trim() || GROQ_DEFAULT_MODEL,
    visionModel:
      String(env.GROQ_VISION_MODEL || GROQ_DEFAULT_VISION_MODEL).trim() || GROQ_DEFAULT_VISION_MODEL,
    key,
  };
}

export function coachStatus(env = process.env) {
  const cfg = coachConfig(env);
  const backup = groqConfig(env);
  return {
    llm: Boolean(cfg || backup),
    provider: cfg ? 'gemini' : backup ? 'groq' : null,
    model: cfg ? cfg.model : backup ? backup.model : null,
    fallback: backup ? 'groq' : null,
  };
}

/** Bitta IP uchun daqiqalik limit. `COACH_RATE_LIMIT=0` bilan o‘chiriladi. */
export function checkRate(ip, env = process.env) {
  const limit = num(env.COACH_RATE_LIMIT, 40);
  if (!limit) return true;
  const now = Date.now();
  const id = ip || 'unknown';
  const entry = rate.get(id);
  if (!entry || entry.reset <= now) {
    rate.set(id, { count: 1, reset: now + 60_000 });
    if (rate.size > 5000) rate.clear();
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}

function cacheKey(model, messages, maxTokens) {
  return createHash('sha256')
    .update(model)
    .update('\u0000')
    .update(String(maxTokens))
    .update('\u0000')
    .update(JSON.stringify(messages))
    .digest('hex');
}

function cacheGet(key, ttl) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > ttl) {
    cache.delete(key);
    return null;
  }
  // LRU: oxirgi ishlatilgan yozuv oxiriga o‘tadi
  cache.delete(key);
  cache.set(key, hit);
  return hit.body;
}

function cacheSet(key, body, max) {
  cache.set(key, { body, at: Date.now() });
  while (cache.size > max) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function clampTokens(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 1200;
  return Math.min(2048, Math.max(64, Math.round(parsed)));
}

async function callUpstream(cfg, payload, timeoutMs = UPSTREAM_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, timeoutMs));
  try {
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.key}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const raw = await res.text();

    if (res.status === 429) {
      const retryAfter = num(res.headers.get('retry-after'), 20);
      return {
        status: 429,
        cached: false,
        cacheable: false,
        body: { error: BUSY_MESSAGE, code: 'busy', retryAfter },
      };
    }
    if (!res.ok) {
      // 401/403 = kalit muammosi; foydalanuvchiga tafsilot ko‘rsatmaymiz
      const detail = raw.length > 300 ? `${raw.slice(0, 300)}…` : raw;
      console.error(`[coach] upstream ${res.status}: ${detail}`);
      return {
        status: 502,
        cached: false,
        cacheable: false,
        body: { error: 'Model xizmatida xatolik yuz berdi.', code: 'upstream' },
      };
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {
        status: 502,
        cached: false,
        cacheable: false,
        body: { error: 'Model javobini o‘qib bo‘lmadi.', code: 'bad-json' },
      };
    }
    const content = parsed?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      return {
        status: 502,
        cached: false,
        cacheable: false,
        body: { error: 'Model bo‘sh javob qaytardi.', code: 'empty' },
      };
    }
    return { status: 200, cached: false, cacheable: true, body: parsed };
  } catch (err) {
    // AbortError = timeout, qolgani tarmoq uzilishi. Kalit hech qachon logga tushmaydi.
    console.error('[coach] request failed:', err?.name, err?.message, err?.cause ?? '');
    return {
      status: 504,
      cached: false,
      cacheable: false,
      body: { error: 'Model bilan aloqa uzildi, qayta urinib ko‘ring.', code: 'network' },
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Xabarda rasm bormi? Groq matn modellari rasmli xabarni 400 bilan rad etadi. */
function hasImage(messages) {
  return messages.some(
    (message) =>
      Array.isArray(message?.content) &&
      message.content.some((part) => part?.type === 'image_url' || part?.type === 'image'),
  );
}

/**
 * Chat so‘rovini bajaradi: avval Gemini, ishlamasa (timeout, 429, 5xx) Groq.
 * @returns {Promise<{status: number, cached: boolean, body: unknown, provider?: string}>}
 */
export async function coachChat(payload, env = process.env) {
  const cfg = coachConfig(env);
  const backup = groqConfig(env);
  if (!cfg && !backup) {
    return { status: 503, cached: false, body: { error: NO_KEY_MESSAGE, code: 'no-key' } };
  }

  const messages = Array.isArray(payload?.messages) ? payload.messages : null;
  if (!messages || messages.length === 0) {
    return { status: 400, cached: false, body: { error: 'messages bo‘sh.', code: 'bad-request' } };
  }
  if (JSON.stringify(messages).length > MAX_MESSAGES_CHARS) {
    return { status: 413, cached: false, body: { error: 'Rasm juda katta. Kichikroq rasm yuboring.', code: 'too-large' } };
  }

  const maxTokens = clampTokens(payload.max_tokens ?? payload.max_completion_tokens);
  const temperature = typeof payload.temperature === 'number' ? payload.temperature : undefined;
  const model = cfg ? cfg.model : backup.model;

  const ttl = num(env.COACH_CACHE_TTL_MS, 30 * 60 * 1000);
  const max = num(env.COACH_CACHE_MAX, 300);
  const key = cacheKey(model, messages, maxTokens);

  if (ttl > 0) {
    const hit = cacheGet(key, ttl);
    if (hit) return { status: 200, cached: true, body: hit };
  }

  const running = inflight.get(key);
  if (running) {
    const shared = await running;
    return { ...shared, cached: true };
  }

  const startedAt = Date.now();
  /** Vercel funksiyasi 60 s da uziladi: umumiy budjet shundan kichik bo‘lsin. */
  const remaining = () => TOTAL_BUDGET_MS - (Date.now() - startedAt);

  const task = (async () => {
    let result = null;
    if (cfg) {
      const body = { model: cfg.model, messages, max_tokens: maxTokens };
      if (cfg.reasoning && cfg.reasoning !== 'off') body.reasoning_effort = cfg.reasoning;
      if (temperature !== undefined) body.temperature = temperature;
      result = await callUpstream(cfg, body, Math.min(PRIMARY_TIMEOUT_MS, remaining()));
    }

    const failed = !result || result.status === 429 || result.status >= 500;
    if (failed && backup) {
      const budget = Math.min(BACKUP_TIMEOUT_MS, remaining());
      if (budget >= 3000) {
        const fbModel = hasImage(messages) ? backup.visionModel : backup.model;
        /** gpt-oss — "o‘ylaydigan" model: 250 token berilsa, hammasini reasoning‘ga
         *  sarflab, bo‘sh javob qaytaradi (o‘lchandi). Shu sababli zaxira uchun
         *  past reasoning va kamida 1024 token beramiz. */
        const fbBody = { model: fbModel, messages, max_tokens: Math.max(maxTokens, 1024) };
        if (fbModel.includes('gpt-oss')) fbBody.reasoning_effort = 'low';
        if (temperature !== undefined) fbBody.temperature = temperature;
        let fb = await callUpstream(backup, fbBody, budget);
        // Tarmoq osilib qolishi (undici/keep-alive) bir marta qayta urinishda o‘tadi.
        if (fb.status === 504 && remaining() >= 5000) {
          fb = await callUpstream(backup, fbBody, Math.min(BACKUP_TIMEOUT_MS, remaining()));
        }
        if (fb.status === 200) {
          console.warn(`[coach] Gemini ishlamadi (${result?.status ?? 'yo‘q'}), Groq ${fbModel} javob berdi.`);
          return { ...fb, provider: 'groq' };
        }
        console.warn(`[coach] Groq ham javob bermadi (${fb.status}, ${fb.body?.code ?? '?'}).`);
        if (!result) result = fb;
      }
    }
    return result;
  })().then((result) => {
    if (result?.cacheable && ttl > 0) cacheSet(key, result.body, max);
    return result;
  });

  inflight.set(key, task);
  try {
    return await task;
  } finally {
    inflight.delete(key);
  }
}
