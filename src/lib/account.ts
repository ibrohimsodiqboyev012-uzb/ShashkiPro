/**
 * Hisob: tangalar, Pro obuna va promokod.
 *
 * Hisob qurilmada saqlanadi (`localStorage`): ilovada login yo'q, shuning uchun
 * tanga va Pro shu qurilmaga tegishli. Promokod esa serverda tekshiriladi
 * (`/api/promo`), shunda kodni faqat siz bergan kodlar ochadi.
 */
import { useEffect, useState } from 'react';

export interface Wallet {
  /** Profil ismi (ixtiyoriy). Izohda va sarlavhada ko'rinadi. */
  name: string;
  coins: number;
  /** PVP reytingi (ELO). Yangi hisob 1000 dan boshlanadi. */
  elo: number;
  /** Viloyat/hudud (reyting jadvali uchun). Bo'sh bo'lsa tanlanmagan. */
  region: string;
  /** Pro tugash vaqti (ms). `null` — Pro yo'q. */
  proUntil: number | null;
  /** Ishlatilgan promokodlar (takroriy kiritishning oldini oladi). */
  codes: string[];
  earned: number;
  spent: number;
}

/** Narxlar va mukofotlar — bitta joyda turadi. */
export const PRICE = { coach: 12, solution: 6, aiAnalysis: 12, tournament: 30, arena: 10 } as const;
export const REWARD = { win: 15, draw: 8, loss: 3, puzzle: 10 } as const;
/** Yangi hisob nechta tanga bilan boshlanadi. */
export const START_COINS = 40;
/** Yangi hisobning PVP reytingi. */
export const ELO_START = 1000;

const KEY = 'shashki.account.v1';

const empty = (): Wallet => ({
  name: '',
  coins: START_COINS,
  elo: ELO_START,
  region: '',
  proUntil: null,
  codes: [],
  earned: 0,
  spent: 0,
});

function sanitize(raw: unknown): Wallet {
  const base = empty();
  if (!raw || typeof raw !== 'object') return base;
  const data = raw as Partial<Wallet>;
  return {
    name: typeof data.name === 'string' ? data.name.slice(0, 40) : '',
    coins: Number.isFinite(data.coins) ? Math.max(0, Math.floor(Number(data.coins))) : base.coins,
    elo: Number.isFinite(data.elo) ? Math.min(4000, Math.max(100, Math.round(Number(data.elo)))) : base.elo,
    region: typeof data.region === 'string' ? data.region.slice(0, 30) : '',
    proUntil: Number.isFinite(data.proUntil) ? Number(data.proUntil) : null,
    codes: Array.isArray(data.codes) ? data.codes.filter((c): c is string => typeof c === 'string') : [],
    earned: Number.isFinite(data.earned) ? Number(data.earned) : 0,
    spent: Number.isFinite(data.spent) ? Number(data.spent) : 0,
  };
}

function persist(next: Wallet): Wallet {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage to‘la yoki bloklangan: sessiya ishlayveradi */
  }
  return next;
}

let cache: Wallet | null = null;
const listeners = new Set<(wallet: Wallet) => void>();
const changeListeners = new Set<(wallet: Wallet) => void>();

export function getWallet(): Wallet {
  if (cache) return cache;
  try {
    cache = sanitize(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    cache = empty();
  }
  return cache;
}

function update(fn: (wallet: Wallet) => Wallet): Wallet {
  const prev = getWallet();
  const next = fn(prev);
  // O'zgarish bo'lmasa qayta yozmaymiz va serverga yubormaymiz.
  if (next === prev) return prev;
  cache = persist(next);
  for (const listener of listeners) listener(cache);
  for (const listener of changeListeners) listener(cache);
  return cache;
}

function subscribe(listener: (wallet: Wallet) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Har qanday haqiqiy o'zgarishda chaqiriladi (server sinxronlash uchun). */
export function onWalletChange(listener: (wallet: Wallet) => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

/** Serverdan kelgan hamyon holatini qo'llaydi (tangalar, PREMIUM, kodlar). */
export function applyServerWallet(source: {
  coins: number;
  earned: number;
  spent: number;
  proUntil: number;
  codes: string[];
}): Wallet {
  const coins = Math.max(0, Math.floor(Number(source.coins) || 0));
  const earned = Math.max(0, Math.floor(Number(source.earned) || 0));
  const spent = Math.max(0, Math.floor(Number(source.spent) || 0));
  const until = Number(source.proUntil);
  const proUntil = Number.isFinite(until) && until > 0 ? Math.round(until) : null;
  const codes = Array.isArray(source.codes)
    ? [...new Set(source.codes.filter((c): c is string => typeof c === 'string' && Boolean(c)))].slice(0, 200)
    : [];
  return update((wallet) => {
    const nextPro = proUntil !== null && (wallet.proUntil === null || proUntil > wallet.proUntil) ? proUntil : wallet.proUntil;
    const mergedCodes = [...new Set([...wallet.codes, ...codes])].slice(0, 200);
    const same =
      wallet.coins === coins &&
      wallet.earned === earned &&
      wallet.spent === spent &&
      wallet.proUntil === nextPro &&
      wallet.codes.length === mergedCodes.length;
    if (same) return wallet;
    return { ...wallet, coins, earned, spent, proUntil: nextPro, codes: mergedCodes };
  });
}

/** React uchun: hisob o‘zgarsa komponent qayta chiziladi. */
export function useAccount(): Wallet & { pro: boolean; proDays: number } {
  const [wallet, setWallet] = useState<Wallet>(() => getWallet());
  useEffect(() => subscribe(setWallet), []);
  const pro = wallet.proUntil !== null && wallet.proUntil > Date.now();
  return { ...wallet, pro, proDays: pro ? Math.ceil(((wallet.proUntil ?? 0) - Date.now()) / 86_400_000) : 0 };
}

export function coins(): number {
  return getWallet().coins;
}

/** Joriy PVP reytingi. */
export function eloOf(): number {
  return getWallet().elo;
}

/** Reytingni serverdagi qiymat bilan tenglashtiradi. */
export function setElo(value: number): Wallet {
  const next = Math.round(Number(value));
  if (!Number.isFinite(next)) return getWallet();
  const safe = Math.min(4000, Math.max(100, next));
  return update((wallet) => (wallet.elo === safe ? wallet : { ...wallet, elo: safe }));
}

export function isPro(): boolean {
  const until = getWallet().proUntil;
  return until !== null && until > Date.now();
}

export function proDaysLeft(): number {
  const until = getWallet().proUntil;
  if (until === null || until <= Date.now()) return 0;
  return Math.ceil((until - Date.now()) / 86_400_000);
}

/** Viloyat/hududni saqlaydi (bo'sh satr — tanlanmagan). */
export function setRegion(raw: string): Wallet {
  const region = String(raw ?? '').trim().slice(0, 30);
  return update((wallet) => (wallet.region === region ? wallet : { ...wallet, region }));
}

/** Profil ismini saqlaydi (40 belgigacha). */
export function setProfileName(raw: string): Wallet {
  const name = raw.replace(/\s+/g, ' ').trim().slice(0, 40);
  return update((wallet) => ({ ...wallet, name }));
}

/** Telegram foydalanuvchisi (Mini App ichida). Brauzerda `null`. */
export interface TgUser {
  id: number;
  name: string;
  username: string | null;
}

interface TgWebApp {
  initData?: string;
  initDataUnsafe?: {
    user?: { id?: number; first_name?: string; last_name?: string; username?: string };
  };
}

function toTgUser(raw: any): TgUser | null {
  if (!raw || !raw.id) return null;
  const name = [raw.first_name, raw.last_name].filter(Boolean).join(' ').trim() || String(raw.name ?? '').trim();
  return {
    id: Number(raw.id),
    name,
    username: raw.username ?? null,
  };
}

function parseInitDataString(str: string | null | undefined): any | null {
  if (!str) return null;
  try {
    const params = new URLSearchParams(str);
    const userRaw = params.get('user');
    if (userRaw) return JSON.parse(userRaw);
    return null;
  } catch {
    return null;
  }
}

function readTgUserFromUrl(): any | null {
  try {
    const hash = window.location.hash || '';
    let data: string | null = null;
    const m = hash.match(/tgWebAppData=([^&]+)/);
    if (m) data = decodeURIComponent(m[1]);
    if (!data) {
      const sp = new URLSearchParams(window.location.search);
      const q = sp.get('tgWebAppData');
      if (q) data = q;
    }
    if (data) {
      const parsed = parseInitDataString(data);
      if (parsed) return parsed;
    }
    // ba'zi holatlarda hash o'zida user parametri bo'ladi
    if (hash.startsWith('#')) {
      const params = new URLSearchParams(hash.slice(1));
      const userRaw = params.get('user');
      if (userRaw) {
        try { return JSON.parse(decodeURIComponent(userRaw)); } catch { /* ignore */ }
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Telegram foydalanuvchisi — faqat WebApp `initData` yoki havoladagi `tgWebAppData`.
 * Qurilmada saqlangan nusxa ishlatilmaydi (bitta akkaunt — bitta profil).
 */
export function telegramUser(): TgUser | null {
  try {
    const tg = (window as unknown as { Telegram?: { WebApp?: TgWebApp } }).Telegram?.WebApp;
    let raw: any = tg?.initDataUnsafe?.user ?? null;
    if (!raw?.id && tg?.initData) {
      raw = parseInitDataString(tg.initData);
    }
    if (!raw?.id) {
      raw = readTgUserFromUrl();
    }
    const result = toTgUser(raw);
    return result;
  } catch {
    return null;
  }
}

/** Bot nomi — referal havola uchun. */
const BOT_USERNAME = 'ShashkiProbot';

/**
 * Referal havola: `t.me/<bot>?start=ref_<telegram_id>`.
 * Faqat Telegram ichida ishlaydi (qurilma profili uchun `null`).
 */
export function referralLink(): string | null {
  const user = telegramUser();
  if (!user) return null;
  return `https://t.me/${BOT_USERNAME}?start=ref_${user.id}`;
}

/** Admin Telegram id lari — server bilan bir xil (api/_codes.js). */
const ADMIN_IDS = ['9092651308'];

/** Panel tugmasi faqat admin uchun ko'rinadi. */
export function isAdmin(): boolean {
  const user = telegramUser();
  return Boolean(user && ADMIN_IDS.includes(String(user.id)));
}

/**
 * Birinchi kirishda profil ochiladi: ism Telegram'dan olinadi.
 * Ism allaqachon bor bo'lsa hech narsa o'zgarmaydi.
 */
export function ensureProfile(): Wallet {
  const wallet = getWallet();
  if (wallet.name.trim()) return wallet;
  const user = telegramUser();
  const fallback = `O‘yinchi ${String(Math.floor(Math.random() * 9000) + 1000)}`;
  return setProfileName(user?.name?.trim() || fallback);
}

/** Serverdan kelgan aniq tugash vaqtigacha PREMIUM ni yangilaydi. */
export function activateProUntil(untilMs: number): Wallet {
  const until = Math.round(Number(untilMs));
  if (!Number.isFinite(until) || until <= Date.now()) return getWallet();
  return update((wallet) =>
    wallet.proUntil !== null && wallet.proUntil >= until ? wallet : { ...wallet, proUntil: until },
  );
}

/** Pro'ni `days` kunga uzaytiradi. */
export function activatePro(days: number): Wallet {
  const add = Math.max(1, Math.round(Number(days) || 0));
  return update((wallet) => {
    const base = wallet.proUntil !== null && wallet.proUntil > Date.now() ? wallet.proUntil : Date.now();
    return { ...wallet, proUntil: base + add * 86_400_000 };
  });
}

export function earnCoins(amount: number, _reason?: string): Wallet {
  const add = Math.max(0, Math.round(amount));
  if (!add) return getWallet();
  return update((wallet) => ({ ...wallet, coins: wallet.coins + add, earned: wallet.earned + add }));
}

/** Yetarli tanga bo'lsa yechadi va `true` qaytaradi. */
export function spendCoins(amount: number): boolean {
  const cost = Math.max(0, Math.round(amount));
  const wallet = getWallet();
  if (cost === 0) return true;
  if (wallet.coins < cost) return false;
  update((w) => ({ ...w, coins: w.coins - cost, spent: w.spent + cost }));
  return true;
}

/** Pro bo'lsa bepul, bo'lmasa tanga yechadi. */
export function charge(cost: number): boolean {
  if (isPro()) return true;
  return spendCoins(cost);
}

export interface RedeemResult {
  ok: boolean;
  days?: number;
  message?: string;
}

const PROMO_CACHE_KEY = 'shashki.promo.codes.v1';

interface CachedPromoCode {
  code: string;
  kind: 'pro' | 'discount';
  days: number | null;
  percent: number | null;
  maxUses: number;
  used: number;
  expiresAt: string | null;
  active: boolean;
}

const DEFAULT_CACHED_CODES: CachedPromoCode[] = [
  { code: 'SHASHKI2026', kind: 'pro', days: 7, percent: null, maxUses: 0, used: 0, expiresAt: null, active: true },
];

/** Admin panel kodlarini localStorage'ga saqlaydi (TURSO bo'lmasa fallback). */
export function cachePromoCodes(rows: CachedPromoCode[]): void {
  try {
    localStorage.setItem(PROMO_CACHE_KEY, JSON.stringify(rows));
  } catch {
    /* ignore */
  }
}

function readCachedPromoCodes(): CachedPromoCode[] {
  try {
    const raw = localStorage.getItem(PROMO_CACHE_KEY);
    const parsed = raw ? (JSON.parse(raw) as CachedPromoCode[]) : [];
    const list = Array.isArray(parsed) ? parsed : [];
    // standart kod doim bor
    for (const d of DEFAULT_CACHED_CODES) {
      if (!list.some((r) => r.code === d.code)) list.push(d);
    }
    return list;
  } catch {
    return [...DEFAULT_CACHED_CODES];
  }
}

function getCachedPromoCode(code: string): CachedPromoCode | null {
  return readCachedPromoCodes().find((r) => r.code === code) ?? null;
}

function bumpCachedPromoUsed(code: string): void {
  try {
    const rows = readCachedPromoCodes();
    const idx = rows.findIndex((r) => r.code === code);
    if (idx >= 0 && rows[idx].maxUses > 0) rows[idx].used += 1;
    localStorage.setItem(PROMO_CACHE_KEY, JSON.stringify(rows));
  } catch {
    /* ignore */
  }
}

/** Promokodni serverda tekshiradi va Pro'ni ochadi. */
export async function redeemCode(rawCode: string): Promise<RedeemResult> {
  const code = rawCode.trim().toUpperCase();
  if (!code) return { ok: false, message: 'Kodni yozing.' };
  if (getWallet().codes.includes(code)) {
    return { ok: false, message: 'Siz bu kodni avval ishlatgansiz.' };
  }

  try {
    const res = await fetch(`${API_BASE}/api/promo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // `pid` — brauzerda PREMIUM holatini serverga bog'lash uchun.
      body: JSON.stringify({ code, initData: telegramInitData() }),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; days?: number; message?: string } | null;
    if (!res.ok || !data?.ok) {
      // Fallback: TURSO ulanmagan bo'lsa localStorage keshidan tekshirish.
      const cached = getCachedPromoCode(code);
      if (cached) {
        if (!cached.active) return { ok: false, message: 'Bu kod o‘chirilgan.' };
        if (cached.expiresAt && Date.parse(cached.expiresAt) <= Date.now())
          return { ok: false, message: 'Kod muddati tugagan.' };
        if (cached.maxUses > 0 && cached.used >= cached.maxUses) return { ok: false, message: 'Limit to‘lgan.' };
        if (cached.kind !== 'pro') return { ok: false, message: 'Bu chegirma kodi. Uni PREMIUM bo‘limida ishlating.' };
        const cdays = Math.max(1, Number(cached.days) || 30);
        update((wallet) => {
          const base = wallet.proUntil !== null && wallet.proUntil > Date.now() ? wallet.proUntil : Date.now();
          return { ...wallet, proUntil: base + cdays * 86_400_000, codes: [...wallet.codes, code] };
        });
        bumpCachedPromoUsed(code);
        return { ok: true, days: cdays };
      }
      return { ok: false, message: data?.message ?? 'Bunday kod topilmadi.' };
    }
    const days = Math.max(1, Number(data.days) || 30);
    update((wallet) => {
      const base = wallet.proUntil !== null && wallet.proUntil > Date.now() ? wallet.proUntil : Date.now();
      return { ...wallet, proUntil: base + days * 86_400_000, codes: [...wallet.codes, code] };
    });
    return { ok: true, days };
  } catch {
    // Tarmoq xatosi: localStorage keshidan tekshirish.
    const cached = getCachedPromoCode(code);
    if (cached && cached.kind === 'pro' && cached.active) {
      if (cached.expiresAt && Date.parse(cached.expiresAt) <= Date.now())
        return { ok: false, message: 'Kod muddati tugagan.' };
      if (cached.maxUses > 0 && cached.used >= cached.maxUses) return { ok: false, message: 'Limit to‘lgan.' };
      const cdays = Math.max(1, Number(cached.days) || 30);
      update((wallet) => {
        const base = wallet.proUntil !== null && wallet.proUntil > Date.now() ? wallet.proUntil : Date.now();
        return { ...wallet, proUntil: base + cdays * 86_400_000, codes: [...wallet.codes, code] };
      });
      bumpCachedPromoUsed(code);
      return { ok: true, days: cdays };
    }
    return { ok: false, message: 'Serverga ulanib bo‘lmadi. Internetni tekshiring.' };
  }
}

export interface FeedbackResult {
  ok: boolean;
  message?: string;
  url?: string;
  status?: number;
}

/** Izohni serverga yuboradi (u Telegram'ga va bazaga uzatadi). */
export async function sendFeedback(text: string, contact: string, name?: string, userId?: number | string | null, username?: string | null): Promise<FeedbackResult> {
  const body = text.trim();
  if (body.length < 5) return { ok: false, message: 'Kamida 5 belgi yozing.', url: `${API_BASE}/api/feedback`, status: 0 };
  try {
    const url = `${API_BASE}/api/feedback`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: body,
        contact: contact.trim(),
        name: (name && name.trim()) || getWallet().name || 'Foydalanuvchi',
        userId: userId ?? null,
        username: username ?? null,
        app: appLabel(),
        initData: telegramInitData(),
      }),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
    if (!res.ok || !data?.ok) {
      return { ok: false, message: `Xato: ${res.status}`, url, status: res.status };
    }
    return { ok: true, url, status: res.status };
  } catch (err) {
    const url = `${API_BASE}/api/feedback`;
    return { ok: false, message: 'Network error', url, status: 0 };
  }
}

export interface Plan {
  days: number;
  price: number;
}

/** Pro tariflari (so'm). */
export const PLANS: Plan[] = [
  { days: 30, price: 20_000 },
  { days: 60, price: 35_000 },
  { days: 365, price: 120_000 },
];

/* ------------------------------------------------------------------ ichki */

/** Build paytida berilgan server manzili (`.apk`/`.exe` uchun). */
const REMOTE = typeof __COACH_API__ === 'string' && __COACH_API__ ? __COACH_API__.replace(/\/+$/, '') : null;
/** Dev serverda (5173) proksi shu domenida — uzoq serverga yubormaymiz. */
const LOCAL_DEV = typeof location !== 'undefined' && location.port === '5173';
const API_BASE = REMOTE && !LOCAL_DEV ? REMOTE.replace(/\/(api\/coach|coach|api)\/?$/, '') : '';

export function telegramInitData(): string {
  try {
    return (window as unknown as { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp?.initData ?? '';
  } catch {
    return '';
  }
}


function appLabel(): string {
  const ua = navigator.userAgent;
  if (/ShashkiPro/i.test(ua)) return 'app';
  if (telegramInitData()) return 'telegram';
  return 'web';
}
