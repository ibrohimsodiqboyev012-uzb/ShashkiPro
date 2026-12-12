/**
 * Taxta va donalar skinlari (do'kon).
 *
 * Tangalar `account.ts` da, faol skin `data-skin` atributi orqali CSS'da
 * qo'llanadi (`styles.css` oxiridagi `html[data-skin=...]` qoidalari).
 * Tungi Neon 500 tanga turadi, lekin 7 kunlik streak qilganlarga bepul
 * ochiladi.
 */
import { useEffect, useState } from 'react';
import { spendCoins } from './account';
import { getStreak } from './streak';

export type SkinId = 'classic' | 'marble' | 'emerald' | 'neon';

export interface BoardSkin {
  id: SkinId;
  name: string;
  price: number;
  /** Shu streakdan boshlab bepul ochiladi (0 — shart yo'q). */
  minStreak: number;
  /** Do'kondagi kichik namuna ranglari. */
  light: string;
  dark: string;
}

export const SKINS: BoardSkin[] = [
  {
    id: 'classic',
    name: "Klassik Yog'och",
    price: 0,
    minStreak: 0,
    light: '#efe3c9',
    dark: '#7c5a43',
  },
  {
    id: 'marble',
    name: 'Qora Marmar & Oltin',
    price: 200,
    minStreak: 0,
    light: '#f2dfb2',
    dark: '#2b2f38',
  },
  {
    id: 'emerald',
    name: 'Zumrad Shohona',
    price: 350,
    minStreak: 0,
    light: '#cdeccd',
    dark: '#1c6647',
  },
  {
    id: 'neon',
    name: 'Tungi Neon',
    price: 500,
    minStreak: 7,
    light: '#2a2340',
    dark: '#0b0b16',
  },
];

export interface SkinState {
  owned: SkinId[];
  active: SkinId;
}

const KEY = 'shashki.skins.v1';
const IDS = SKINS.map((skin) => skin.id);

function isSkinId(value: unknown): value is SkinId {
  return typeof value === 'string' && IDS.includes(value as SkinId);
}

function load(): SkinState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<SkinState> | null;
    const owned = Array.isArray(raw?.owned) ? raw.owned.filter(isSkinId) : [];
    const active = isSkinId(raw?.active) ? raw.active : 'classic';
    return { owned: [...new Set<SkinId>(['classic', ...owned])], active };
  } catch {
    return { owned: ['classic'], active: 'classic' };
  }
}

let cache: SkinState | null = null;
const listeners = new Set<(state: SkinState) => void>();

export function getSkins(): SkinState {
  if (!cache) cache = load();
  return cache;
}

function save(next: SkinState): SkinState {
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  syncSkin();
  for (const listener of listeners) listener(next);
  return next;
}

/** Faol skinni CSS'ga qo'llaydi (`html[data-skin=...]`). */
export function syncSkin(): void {
  try {
    document.documentElement.dataset.skin = getSkins().active;
  } catch {
    /* ignore */
  }
}

/** React uchun: skin o'zgarsa komponent qayta chiziladi. */
export function useSkins(): SkinState {
  const [state, setState] = useState<SkinState>(() => getSkins());
  useEffect(() => {
    listeners.add(setState);
    return () => {
      listeners.delete(setState);
    };
  }, []);
  return state;
}

/** Skin ochiqmi: bepul, sotib olingan yoki streak bo'yicha ochilgan. */
export function isUnlocked(id: SkinId): boolean {
  const skin = SKINS.find((item) => item.id === id);
  if (!skin || skin.price === 0) return true;
  if (getSkins().owned.includes(id)) return true;
  const streak = getStreak().streak;
  return skin.minStreak > 0 && streak >= skin.minStreak;
}

/** Tungi Neon streak bilan bepul ochilgan bo'lsa narx 0 ko'rinadi. */
export function skinPrice(id: SkinId): number {
  const skin = SKINS.find((item) => item.id === id);
  if (!skin) return 0;
  if (skin.price === 0 || getSkins().owned.includes(id)) return 0;
  const streak = getStreak().streak;
  if (skin.minStreak > 0 && streak >= skin.minStreak) return 0;
  return skin.price;
}

/** Skinni sotib olish (tanga yetmasa `false`). */
export function buySkin(id: SkinId): { ok: boolean; message?: string } {
  const skin = SKINS.find((item) => item.id === id);
  if (!skin) return { ok: false, message: 'Bunday skin yo‘q.' };
  const state = getSkins();
  if (state.owned.includes(id)) return { ok: true };
  const price = skinPrice(id);
  if (price > 0 && !spendCoins(price)) {
    return { ok: false, message: `Tanga yetmadi. Kerak: ${price}.` };
  }
  save({ owned: [...new Set<SkinId>([...state.owned, id])], active: id });
  return { ok: true };
}

/** Faol skinni almashtirish (faqat ochiq skin uchun). */
export function applySkin(id: SkinId): { ok: boolean; message?: string } {
  if (!isUnlocked(id)) return { ok: false, message: 'Avval bu skinni oling.' };
  const state = getSkins();
  save({ owned: state.owned, active: id });
  return { ok: true };
}
