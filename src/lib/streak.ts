/**
 * Kunlik streak: har kuni kamida bitta o'yin yoki masala — streak +1.
 *
 * Mukofot: 1-kun 20 tanga, 3-kun 50 tanga, 7-kun 150 tanga.
 * Holat qurilmada (`localStorage`) saqlanadi, tangalar `account.ts` orqali
 * qo'shiladi. Kun mahalliy vaqt bilan hisoblanadi.
 */
import { useEffect, useState } from 'react';
import { earnCoins } from './account';

export interface StreakState {
  /** Oxirgi faollik kuni: `YYYY-MM-DD`. */
  last: string;
  streak: number;
  best: number;
}

export const STREAK_REWARDS: Array<{ day: number; coins: number }> = [
  { day: 1, coins: 20 },
  { day: 3, coins: 50 },
  { day: 7, coins: 150 },
];

const KEY = 'shashki.streak.v1';

function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function today(): string {
  return dayKey(new Date());
}

function yesterday(): string {
  const date = new Date();
  date.setDate(date.getDate() - 1);
  return dayKey(date);
}

function load(): StreakState {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<StreakState> | null;
    if (!raw || typeof raw !== 'object') return { last: '', streak: 0, best: 0 };
    const streak = Number.isFinite(raw.streak) ? Math.max(0, Math.floor(Number(raw.streak))) : 0;
    return {
      last: typeof raw.last === 'string' ? raw.last : '',
      streak,
      best: Number.isFinite(raw.best) ? Math.max(streak, Math.floor(Number(raw.best))) : streak,
    };
  } catch {
    return { last: '', streak: 0, best: 0 };
  }
}

let cache: StreakState | null = null;
const listeners = new Set<(state: StreakState) => void>();
const changeListeners = new Set<(state: StreakState) => void>();

export function getStreak(): StreakState {
  if (!cache) cache = load();
  return cache;
}

function save(next: StreakState): StreakState {
  const prev = cache;
  cache = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage to'la yoki bloklangan: sessiya ishlayveradi */
  }
  const changed = !prev || prev.last !== next.last || prev.streak !== next.streak || prev.best !== next.best;
  for (const listener of listeners) listener(next);
  if (changed) for (const listener of changeListeners) listener(next);
  return next;
}

/** Har qanday haqiqiy o'zgarishda chaqiriladi (server sinxronlash uchun). */
export function onStreakChange(listener: (state: StreakState) => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

/**
 * Serverdan kelgan streak holatini qo'llaydi. Qaytadi: `true` — lokal holat
 * serverdan yangiroq (keyin serverga yuboriladi).
 */
export function applyServerStreak(source: { last: string; streak: number; best: number }): boolean {
  const local = getStreak();
  const serverLast = typeof source.last === 'string' ? source.last : '';
  const serverStreak = Math.max(0, Math.floor(Number(source.streak) || 0));
  const serverBest = Math.max(serverStreak, Math.floor(Number(source.best) || 0));
  if (!serverLast && serverStreak === 0) return local.last !== '' || local.streak > 0;
  // Lokal holat yangiroq yoki shu kunda ko'proq streak: lokal qoladi.
  if (local.last > serverLast || (local.last === serverLast && local.streak > serverStreak)) {
    const best = Math.max(local.best, serverBest);
    if (best !== local.best) save({ ...local, best });
    return true;
  }
  const next: StreakState = { last: serverLast, streak: serverStreak, best: Math.max(local.best, serverBest) };
  if (next.last !== local.last || next.streak !== local.streak || next.best !== local.best) save(next);
  return false;
}

/** React uchun: streak o'zgarsa komponent qayta chiziladi. */
export function useStreak(): StreakState {
  const [state, setState] = useState<StreakState>(() => getStreak());
  useEffect(() => {
    listeners.add(setState);
    return () => {
      listeners.delete(setState);
    };
  }, []);
  return state;
}

/** Shu kungi streak uchun mukofot (faqat aniq kunlarda). */
function rewardFor(streak: number): number {
  if (streak > 0 && streak % 7 === 0) return 150;
  const exact = STREAK_REWARDS.find((reward) => reward.day === streak);
  return exact ? exact.coins : 0;
}

/** Bugun streak allaqachon hisoblanganmi. */
export function streakToday(): boolean {
  return getStreak().last === today();
}

/** Keyingi mukofot kuni va tangasi (profil ko'rsatkichi uchun). */
export function nextReward(streak: number): { day: number; coins: number; inDays: number } {
  if (streak < 1) return { day: 1, coins: 20, inDays: 1 };
  const ahead = STREAK_REWARDS.map((reward) => reward.day).filter((day) => day > streak);
  const day = ahead.length ? ahead[0] : (Math.floor(streak / 7) + 1) * 7;
  const coins = day % 7 === 0 ? 150 : STREAK_REWARDS.find((reward) => reward.day === day)?.coins ?? 20;
  return { day, coins, inDays: day - streak };
}

export interface StreakTouch {
  /** Bugungi streak. */
  streak: number;
  /** Bugun qo'shilgan tanga (0 — bugun allaqachon hisoblangan). */
  coins: number;
  /** Bugun streak oshdimi. */
  grown: boolean;
}

/**
 * Kunlik faollikni yozadi: o'yin tugadi yoki masala yechildi.
 * Bir kunda faqat bir marta ishlaydi.
 */
export function touchStreak(): StreakTouch {
  const state = getStreak();
  const now = today();
  if (state.last === now) return { streak: state.streak, coins: 0, grown: false };

  const streak = state.last === yesterday() ? state.streak + 1 : 1;
  const coins = rewardFor(streak);
  if (coins > 0) earnCoins(coins);
  const best = Math.max(state.best, streak);
  save({ last: now, streak, best });
  return { streak, coins, grown: true };
}
