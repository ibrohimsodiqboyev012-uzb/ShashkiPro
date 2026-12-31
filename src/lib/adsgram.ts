/**
 * Adsgram.ai Reward Video SDK bilan ishlash.
 *
 * SDK: https://sad.adsgram.ai/js/sad.min.js
 * Blok ID: `.env` dagi `VITE_ADSGRAM_BLOCK_ID` (ochiq ID, maxfiy kalit emas).
 *
 * `show()` tugagach `onReward` yoki `result.done === true` bo'lsa reklama
 * to'liq ko'rilgan hisoblanadi. Premium obunachilarga reklama ko'rsatilmaydi —
 * bu tekshiruvni chaqiruvchi komponent bajaradi.
 */

interface AdsgramResult {
  done?: boolean;
  error?: unknown;
  reason?: string;
  description?: string;
}

interface AdsgramController {
  show: () => Promise<AdsgramResult | undefined>;
}

interface AdsgramOptions {
  blockId: string;
  onReward?: () => void;
}

interface AdsgramSdk {
  init: (options: AdsgramOptions) => AdsgramController;
}

declare global {
  interface Window {
    Adsgram?: AdsgramSdk;
  }
}

const SDK_URL = 'https://sad.adsgram.ai/js/sad.min.js';

let sdkPromise: Promise<AdsgramSdk | null> | null = null;
let controllerCache: { blockId: string; controller: AdsgramController } | null = null;
let rewardFlag = false;
let showing = false;

function loadSdk(): Promise<AdsgramSdk | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.Adsgram?.init) return Promise.resolve(window.Adsgram);
  if (sdkPromise) {
    return sdkPromise.then((sdk) => {
      if (!sdk) sdkPromise = null;
      return sdk;
    });
  }

  sdkPromise = new Promise<AdsgramSdk | null>((resolve) => {
    let settled = false;
    let timer = 0;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (timer) window.clearInterval(timer);
      resolve(ok && window.Adsgram?.init ? window.Adsgram : null);
    };

    if (window.Adsgram?.init) {
      finish(true);
      return;
    }

    let script = document.querySelector<HTMLScriptElement>(`script[src="${SDK_URL}"]`);
    if (!script) {
      script = document.createElement('script');
      script.src = SDK_URL;
      script.async = true;
      document.head.appendChild(script);
    }
    script.addEventListener('load', () => finish(true), { once: true });
    script.addEventListener('error', () => finish(false), { once: true });

    let tries = 0;
    timer = window.setInterval(() => {
      tries += 1;
      if (window.Adsgram?.init) finish(true);
      else if (tries >= 40) finish(false);
    }, 100);
  });

  return sdkPromise.then((sdk) => {
    if (!sdk) sdkPromise = null;
    return sdk;
  });
}

export function adsgramBlockId(): string {
  const raw = import.meta.env.VITE_ADSGRAM_BLOCK_ID;
  return typeof raw === 'string' ? raw.trim() : '';
}

/** Reklama faqat Telegram ichida ishlaydi (initData bo‘lsa). */
function inTelegram(): boolean {
  try {
    const tg = (window as unknown as { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp;
    return Boolean(tg?.initData);
  } catch {
    return false;
  }
}

/** SDK xatosini foydalanuvchiga tushunarli o‘zbekcha xabarga aylantiradi. */
function errorMessage(err: unknown): string {
  const info = (err && typeof err === 'object' ? err : null) as
    | { description?: string; reason?: string; message?: string }
    | null;
  const text = String(info?.description || info?.reason || info?.message || '').trim();
  const low = text.toLowerCase();
  if (!low) return 'Reklama yopildi. Bonus berilmadi.';
  if (low.includes('no available ad') || low.includes('no ads') || low.includes('no banner')) {
    return 'Hozircha reklama mavjud emas. Keyinroq urinib ko‘ring.';
  }
  if (low.includes('wrong referer') || low.includes('not equal to')) {
    return 'Reklama sozlamasi bu manzilga mos emas. Admin bilan bog‘laning.';
  }
  if (low.includes('not active') || low.includes('moderation')) {
    return 'Reklama bloki hozircha faol emas. Keyinroq urinib ko‘ring.';
  }
  if (low.includes('not found') || low.includes('blockid')) {
    return 'Reklama bloki topilmadi. Admin bilan bog‘laning.';
  }
  if (low.includes('several ads') || low.includes('attempt to call show')) {
    return 'Biroz kutib, qayta urinib ko‘ring.';
  }
  if (low.includes('telegram environment') || low.includes('launch parameters')) {
    return 'Reklama faqat Telegram ilovasida ishlaydi.';
  }
  if (low.includes('skipped')) {
    return 'Reklama to‘liq ko‘rilmadi. Bonus berilmadi.';
  }
  if (low.includes('session too old')) {
    return 'Sessiya eskirgan. Mini App’ni qayta oching.';
  }
  return 'Reklama ko‘rsatilmadi. Bonus berilmadi.';
}

export async function showRewardedAd(): Promise<{ rewarded: boolean; message?: string }> {
  const blockId = adsgramBlockId();
  if (!blockId) {
    return {
      rewarded: false,
      message: 'Reklama bloki sozlanmagan. .env fayliga VITE_ADSGRAM_BLOCK_ID qo‘shing.',
    };
  }
  if (!inTelegram()) {
    return {
      rewarded: false,
      message: 'Reklama faqat Telegram ilovasida ishlaydi.',
    };
  }
  if (showing) {
    return { rewarded: false, message: 'Reklama allaqachon ochilgan.' };
  }
  const sdk = await loadSdk();
  if (!sdk) {
    return {
      rewarded: false,
      message: 'Reklama serveri yuklanmadi. Internetni tekshirib, qayta urinib ko‘ring.',
    };
  }

  showing = true;
  rewardFlag = false;
  try {
    if (!controllerCache || controllerCache.blockId !== blockId) {
      controllerCache = {
        blockId,
        controller: sdk.init({
          blockId,
          onReward: () => {
            rewardFlag = true;
          },
        }),
      };
    }
    const result = await controllerCache.controller.show();
    if (rewardFlag || result?.done) return { rewarded: true };
    return { rewarded: false, message: 'Reklama to‘liq ko‘rilmadi. Bonus berilmadi.' };
  } catch (err) {
    if (rewardFlag) return { rewarded: true };
    return { rewarded: false, message: errorMessage(err) };
  } finally {
    showing = false;
  }
}
