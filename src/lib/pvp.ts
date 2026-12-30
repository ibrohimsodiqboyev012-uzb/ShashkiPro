/**
 * PVP mijozi: xona yaratish, qo'shilish, yurish va holatni so'rash.
 *
 * Server: `api/pvp.js`. Soat serverda yuritiladi, shuning uchun ikki
 * qurilmada vaqt bir xil ko'rinadi.
 */
import type { Move } from '../engine/rules';

export interface PvpRoom {
  id: string;
  fen: string;
  turn: 'white' | 'black';
  moves: string[];
  white: string | null;
  black: string | null;
  /** Eng yuqori medal (🥇/🥈/🥉) yoki `null`. */
  whiteMedal?: string | null;
  blackMedal?: string | null;
  minutes: number;
  inc: number;
  status: 'waiting' | 'playing' | 'finished';
  result: 'white' | 'black' | 'draw' | null;
  you: 'white' | 'black' | null;
  whiteLeft: number;
  blackLeft: number;
  turnAt: string;
  lastMoveAt: string | null;
  moveVersion: number;
  drawOffer: 'you' | 'them' | null;
  isPrivate: boolean;
  variant: 'standard' | 'idf';
  quietPlies: number;
  nocapPlies: number;
  totalPieces: number;
  resultReason: string | null;
  /** Ikkala tomonning reytingi (partiya boshida). */
  whiteElo: number;
  blackElo: number;
  /** Sizning reytingingiz (o'yin tugagan bo'lsa — yangi qiymat). */
  yourElo: number;
  oppElo: number;
  /** Tugagan partiyada reyting o'zgarishi. */
  eloDelta: number;
  /** Raqib oxirgi marta qachon javob bergan (aloqa uzilishini ko'rsatish uchun). */
  oppSeen: string | null;
  /** Durang taklifi uchun qolgan vaqt (ms). */
  drawOfferLeft: number;
  /** Shu o'yinchining qolgan durang takliflari soni (partiyada ko'pi bilan 2). */
  drawsLeft: number;
  serverNow: number;
}

export interface PvpResult {
  ok: boolean;
  room?: PvpRoom;
  message?: string;
}

const PID_KEY = 'shashki.pvp.pid';

/**
 * Mehmon belgisi — faqat Telegram tashqarisida o'yin xonasini saqlash uchun.
 * Profil, reyting va tarix faqat Telegram `initData` bilan aniqlanadi.
 */
export function playerId(): string {
  try {
    const saved = localStorage.getItem(PID_KEY);
    if (saved) return saved;
    const id = Math.random().toString(36).slice(2, 12);
    localStorage.setItem(PID_KEY, id);
    return id;
  } catch {
    return 'anonim';
  }
}

function initData(): string {
  try {
    return (window as unknown as { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp
      ?.initData ?? '';
  } catch {
    return '';
  }
}

/** Telegram ichida `pid` yuborilmaydi: kim ekani faqat `initData` dan olinadi. */
function body(payload: Record<string, unknown>): Record<string, unknown> {
  const data = initData();
  return data ? { ...payload, initData: data } : { ...payload, pid: playerId(), initData: '' };
}

async function call(payload: Record<string, unknown>): Promise<PvpResult> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch('/api/pvp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body(payload)),
      signal: controller.signal,
    });
    const data = (await res.json().catch(() => null)) as
      | { ok?: boolean; room?: PvpRoom; message?: string }
      | null;
    if (!res.ok || !data?.ok) return { ok: false, message: data?.message ?? 'Server javob bermadi.' };
    return { ok: true, room: data.room };
  } catch (err) {
    if (err && (err as { name?: string }).name === 'AbortError') {
      return { ok: false, message: 'Server javob bermadi (vaqt tugadi). Qayta urinib ko‘ring.' };
    }
    return { ok: false, message: 'Serverga ulanib bo‘lmadi. Internetni tekshiring.' };
  } finally {
    window.clearTimeout(timer);
  }
}

export const createRoom = (minutes: number, inc: number, name: string, isPrivate = false, variant: 'standard' | 'idf' = 'standard') =>
  call({ action: 'create', minutes, inc, name, isPrivate, variant });

/** Tez o'yin: server reytingi yaqin raqibni qidiradi. */
export const quickMatch = (minutes: number, inc: number, name: string, variant: 'standard' | 'idf' = 'standard') =>
  call({ action: 'quick', minutes, inc, name, variant });

/** Serverdagi reytingni oladi (lokal nusxa eskirgan bo'lishi mumkin). */
export async function fetchRating(): Promise<number | null> {
  try {
    const res = await fetch('/api/pvp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body({ action: 'rating' })),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; elo?: number } | null;
    return data?.ok && Number.isFinite(data.elo) ? Number(data.elo) : null;
  } catch {
    return null;
  }
}

export interface PvpOnlineRow {
  id: string;
  name: string;
  medal?: string | null;
  elo: number;
  minutes: number;
  inc: number;
  variant: 'standard' | 'idf';
}

/** Hozir raqib kutayotgan ochiq xonalar va jonli partiyalar soni. */
export async function fetchOnline(): Promise<{ waiting: PvpOnlineRow[]; live: number }> {
  try {
    const res = await fetch('/api/pvp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body({ action: 'online' })),
    });
    const data = (await res.json().catch(() => null)) as
      | { ok?: boolean; waiting?: PvpOnlineRow[]; live?: number }
      | null;
    if (!data?.ok) return { waiting: [], live: 0 };
    return { waiting: Array.isArray(data.waiting) ? data.waiting : [], live: Number(data.live) || 0 };
  } catch {
    return { waiting: [], live: 0 };
  }
}

export const joinRoom = (room: string, name: string) => call({ action: 'join', room, name });

export const roomState = (room: string) => call({ action: 'state', room });

export const sendMove = (room: string, fen: string, move: Move, fromKing = false) =>
  call({
    action: 'move',
    room,
    fen,
    uci: `${move.from}-${move.to}`,
    move: { from: move.from, to: move.to, path: move.path, captured: move.caps, isKing: move.promoted, fromKing },
  });

export const resignRoom = (room: string) => call({ action: 'resign', room });
export const leaveRoom = (room: string) => call({ action: 'leave', room });
export const offerDraw = (room: string) => call({ action: 'draw', room });
export const acceptDraw = (room: string) => call({ action: 'draw-accept', room });
export const declineDraw = (room: string) => call({ action: 'draw-decline', room });

export interface PvpHistoryMove {
  from: number;
  to: number;
  path?: number[];
  captured?: number[];
  isKing?: boolean;
}

export interface PvpHistoryItem {
  id: string;
  white: string;
  black: string;
  whiteId: string | null;
  blackId: string | null;
  winner: 'white' | 'black' | 'draw';
  you: 'white' | 'black' | null;
  result: 'win' | 'loss' | 'draw';
  reason: string;
  timeControl: string;
  playedAt: string;
}

export interface PvpHistoryGame extends PvpHistoryItem {
  moves: PvpHistoryMove[];
}

/** O'yinchining oxirgi PVP o'yinlari (yurishlarsiz). */
export async function fetchHistory(): Promise<PvpHistoryItem[]> {
  try {
    const res = await fetch('/api/pvp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body({ action: 'history' })),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; games?: PvpHistoryItem[] } | null;
    return data?.ok && Array.isArray(data.games) ? data.games : [];
  } catch {
    return [];
  }
}

/** Bitta o'yin: barcha yurishlar bilan. */
export async function fetchHistoryGame(id: string): Promise<PvpHistoryGame | null> {
  try {
    const res = await fetch('/api/pvp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body({ action: 'history-game', id })),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; game?: PvpHistoryGame } | null;
    return data?.ok && data.game ? data.game : null;
  } catch {
    return null;
  }
}

export const HISTORY_REASON: Record<string, string> = {
  resign: 'taslim bo‘lish',
  nomoves: 'yurish qolmadi',
  afk: 'aloqa uzildi',
  time: 'vaqt tugadi',
  draw: 'kelishuv',
  leave: 'chiqib ketish',
  finish: 'yakun',
};

export interface TimeControl {
  label: string;
  minutes: number;
  inc: number;
  kind: 'bullet' | 'blitz' | 'rapid' | 'classic';
}

/** Tayyor vaqt nazoratlari. */
export const CONTROLS: TimeControl[] = [
  { label: '1+0', minutes: 1, inc: 0, kind: 'bullet' },
  { label: '3+2', minutes: 3, inc: 2, kind: 'blitz' },
  { label: '5+3', minutes: 5, inc: 3, kind: 'blitz' },
  { label: '10+5', minutes: 10, inc: 5, kind: 'rapid' },
  { label: '15+10', minutes: 15, inc: 10, kind: 'classic' },
];

export const KIND_UZ: Record<TimeControl['kind'], string> = {
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  classic: 'Klassik',
};

export function clockText(ms: number): string {
  const value = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(value / 60);
  const s = value % 60;
  if (value < 20) return `0:${String(value).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}
