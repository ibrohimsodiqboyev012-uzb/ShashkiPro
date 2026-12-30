/**
 * Ustoz AI bilan yagona aloqa nuqtasi.
 *
 * Kalit hech qachon shu faylga yoki ilova bundle'iga tushmaydi: so‘rovlar
 * `/api/coach` orqali ketadi (Vercel serverless funksiyasi `api/coach.js`,
 * dev-server proksisi yoki `.exe` ichidagi lokal server).
 *
 * `.exe`/`.apk` boshqa qurilmada o‘z serveri bo‘lmaydi — build paytida
 * `COACH_API=https://…/api/coach` berilsa, ilova to‘g‘ridan-to‘g‘ri shu
 * manzilga murojaat qiladi (kalit baribir serverda qoladi).
 */

export interface ChatStatus {
  llm: boolean;
  provider: string | null;
  model: string | null;
  direct: boolean;
}

export type ChatErrorCode =
  | 'premium'
  | 'daily-limit'
  | 'busy'
  | 'no-key'
  | 'network'
  | 'upstream'
  | 'empty'
  | 'too-large'
  | 'bad-json'
  | 'http';

export interface ChatResult {
  ok: boolean;
  answer?: string;
  code?: ChatErrorCode;
  message?: string;
}

/** Build paytida beriladigan uzoq server manzili (bo‘sh bo‘lsa — shu domen). */
const REMOTE = typeof __COACH_API__ === 'string' && __COACH_API__ ? __COACH_API__.replace(/\/+$/, '') : null;

const API = REMOTE ?? '/api/coach';

export async function chatStatus(): Promise<ChatStatus> {
  try {
    const res = await fetch(API, { headers: { Accept: 'application/json' } });
    const data = (await res.json()) as {
      llm?: boolean;
      provider?: string | null;
      model?: string | null;
    };
    return {
      llm: Boolean(data.llm),
      provider: data.provider ?? null,
      model: data.model ?? null,
      direct: false,
    };
  } catch {
    return { llm: false, provider: null, model: null, direct: false };
  }
}

export async function chatComplete(payload: {
  messages: unknown[];
  max_tokens?: number;
  /** Tanga evaziga olingan qo'shimcha tahlil (kunlik limitdan keyin). */
  extra?: boolean;
}): Promise<ChatResult> {
  try {
    const res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Server PREMIUM holatini shu belgi bo'yicha tekshiradi.
      body: JSON.stringify({ ...payload, pid: playerId(), initData: telegramInitData() }),
    });
    const raw = await res.text();
    const data = parseJson(raw);

    if (data?.code === 'daily-limit') {
      return {
        ok: false,
        code: 'daily-limit',
        message: errText(data) ?? 'Bugungi bepul tahlil tugadi.',
      };
    }
    if (res.status === 403 || data?.code === 'premium') {
      return { ok: false, code: 'premium', message: errText(data) ?? 'Bu funksiya PREMIUM obunasiga kiradi.' };
    }
    if (res.status === 429 || data?.code === 'busy') {
      return { ok: false, code: 'busy', message: errText(data) };
    }
    if (res.status === 503 || data?.code === 'no-key') {
      return { ok: false, code: 'no-key', message: errText(data) };
    }
    if (res.status === 413 || data?.code === 'too-large') {
      return { ok: false, code: 'too-large', message: errText(data) };
    }
    if (!res.ok) {
      return { ok: false, code: 'upstream', message: errText(data) ?? `${res.status} ${trim(raw)}` };
    }

    const content = data?.choices?.[0]?.message?.content;
    if (typeof content === 'string' && content.trim()) {
      return { ok: true, answer: content.trim() };
    }
    return { ok: false, code: 'empty', message: errText(data) };
  } catch (err) {
    // telefonda/oflayn kompyuterda shu yerga tushadi
    return { ok: false, code: 'network', message: String(err) };
  }
}

interface UpstreamBody {
  choices?: Array<{ message?: { content?: unknown } }>;
  error?: { message?: string } | string;
  code?: string;
  message?: string;
}

function errText(data: UpstreamBody | null): string | undefined {
  const err = data?.error;
  if (typeof err === 'string') return err;
  return err?.message;
}

function parseJson(raw: string): UpstreamBody | null {
  try {
    return JSON.parse(raw) as UpstreamBody;
  } catch {
    return null;
  }
}

const trim = (text: string) => (text.length > 300 ? `${text.slice(0, 300)}…` : text);

/** PVP bilan bir xil qurilma belgisi (PREMIUM serverda shu kalitda turadi). */
function playerId(): string {
  try {
    const key = 'shashki.pvp.pid';
    const saved = localStorage.getItem(key);
    if (saved) return saved;
    const id = Math.random().toString(36).slice(2, 12);
    localStorage.setItem(key, id);
    return id;
  } catch {
    return 'anonim';
  }
}

function telegramInitData(): string {
  try {
    return (window as unknown as { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp
      ?.initData ?? '';
  } catch {
    return '';
  }
}
