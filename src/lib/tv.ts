/**
 * Shashka TV mijozi: jonli partiyalar ro'yxati, tomosha va reaksiyalar.
 *
 * Server: `api/tv.js`. Jonli yangilanish so'rov (polling) bilan keladi —
 * Vercel'da WebSocket yo'q, shuning uchun 1.5 sekundda bir marta so'raladi.
 */
import { playerId } from './pvp';

export interface TvGame {
  id: string;
  white: string;
  black: string;
  whiteElo: number;
  blackElo: number;
  minutes: number;
  inc: number;
  fen: string;
  turn: 'white' | 'black';
  moveCount: number;
  lastMoveAt: string | null;
  viewers: number;
}

export interface TvMove {
  from: number;
  to: number;
  path: number[];
  captured: number[];
}

export interface TvWatchRoom {
  id: string;
  fen: string;
  turn: 'white' | 'black';
  moveCount: number;
  white: string;
  black: string;
  whiteElo: number;
  blackElo: number;
  minutes: number;
  inc: number;
  whiteLeft: number;
  blackLeft: number;
  turnAt: string;
  status: 'waiting' | 'playing' | 'finished';
  result: 'white' | 'black' | 'draw' | null;
  lastMove: TvMove | null;
  isPrivate: boolean;
  serverNow: number;
}

export interface TvReaction {
  emoji: string;
  at: number;
}

/** Taxta ustida chiqadigan reaksiyalar (serverdagi ro'yxat bilan bir xil). */
export const REACTIONS = ['🔥', '👏', '😱', '😂'] as const;

function initData(): string {
  try {
    return (window as unknown as { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp?.initData ?? '';
  } catch {
    return '';
  }
}

async function call<T>(payload: Record<string, unknown>): Promise<T | null> {
  try {
    const res = await fetch('/api/tv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, pid: playerId(), initData: initData() }),
    });
    const data = (await res.json().catch(() => null)) as (T & { ok?: boolean }) | null;
    return data?.ok ? data : null;
  } catch {
    return null;
  }
}

/** Jonli partiyalar ro'yxati (eng yuqori ELO birinchi). Xato bo'lsa null qaytaradi. */
export async function fetchLive(): Promise<TvGame[] | null> {
  const data = await call<{ games?: TvGame[] }>({ action: 'list' });
  if (!data) return null;
  return data.games ?? [];
}

/** Bitta partiyani tomosha qilish. `since` — oxirgi ko'rilgan reaksiya vaqti. */
export async function watchGame(
  room: string,
  since: number,
): Promise<{ room: TvWatchRoom; viewers: number; reactions: TvReaction[]; now: number } | null> {
  const data = await call<{ room?: TvWatchRoom; viewers?: number; reactions?: TvReaction[]; now?: number }>({
    action: 'watch',
    room,
    since,
  });
  if (!data?.room) return null;
  return {
    room: data.room,
    viewers: Number(data.viewers) || 0,
    reactions: data.reactions ?? [],
    now: Number(data.now) || Date.now(),
  };
}

/** Reaksiya yuborish (🔥, 👏, 😱, 😂). */
export async function sendReaction(room: string, emoji: string): Promise<boolean> {
  const data = await call<{ ok?: boolean }>({ action: 'react', room, emoji });
  return Boolean(data);
}
