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

export async function showRewardedAd(): Promise<{ rewarded: boolean; message?: string }> {
  const blockId = adsgramBlockId();
  if (!blockId) {
    return {
      rewarded: false,
      message: 'Reklama bloki sozlanmagan. .env fayliga VITE_ADSGRAM_BLOCK_ID qo‘shing.',
    };
  }
  const sdk = await loadSdk();
  if (!sdk) {
    return {
      rewarded: false,
      message: 'Reklama serveri yuklanmadi. Internetni tekshirib, qayta urinib ko‘ring.',
    };
  }

  let rewarded = false;
  try {
    const controller = sdk.init({
      blockId,
      onReward: () => {
        rewarded = true;
      },
    });
    const result = await controller.show();
    if (rewarded || result?.done) return { rewarded: true };
    return { rewarded: false, message: 'Reklama to‘liq ko‘rilmadi. Bonus berilmadi.' };
  } catch (err) {
    if (rewarded) return { rewarded: true };
    const info = (err && typeof err === 'object' ? err : null) as { reason?: string; message?: string } | null;
    const code = info?.reason || info?.message;
    if (code === 'noAds' || code === 'no-ads') {
      return { rewarded: false, message: 'Hozircha reklama mavjud emas. Keyinroq urinib ko‘ring.' };
    }
    return {
      rewarded: false,
      message: code ? `Reklama yopildi (${code}).` : 'Reklama yopildi. Bonus berilmadi.',
    };
  }
}
