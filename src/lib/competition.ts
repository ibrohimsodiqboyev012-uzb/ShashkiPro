/**
 * Reyting (leaderboard) va Arena turniri uchun mijoz.
 *
 * Server: `api/leaderboard.js` va `api/tournament.js`.
 * Kim: faqat Telegram `initData` — qurilma belgisi ishlatilmaydi.
 */

/** Viloyat/hudud ro'yxati (serverdagi `api/_regions.js` bilan bir xil). */
export const REGIONS = [
  'Toshkent sh.',
  'Toshkent vil.',
  'Samarqand',
  'Andijon',
  'Farg‘ona',
  'Namangan',
  'Buxoro',
  'Xorazm',
  'Qashqadaryo',
  'Surxondaryo',
  'Jizzax',
  'Sirdaryo',
  'Navoiy',
  'Qoraqalpog‘iston',
] as const;

export type RegionName = (typeof REGIONS)[number];

function initData(): string {
  try {
    return (window as unknown as { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp?.initData ?? '';
  } catch {
    return '';
  }
}

async function post<T>(path: string, payload: Record<string, unknown>): Promise<T | null> {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, initData: initData() }),
    });
    const data = (await res.json().catch(() => null)) as (T & { ok?: boolean }) | null;
    return data ?? null;
  } catch {
    return null;
  }
}

export interface RatingRow {
  rank: number;
  pid: string;
  name: string;
  region: string | null;
  elo: number;
  games: number;
  wins: number;
  /** Eng yuqori medal (🥇/🥈/🥉) yoki `null`. */
  medal?: string | null;
}

export interface RatingYou {
  pid: string;
  name: string;
  elo: number;
  games: number;
  region: string | null;
  medal?: string | null;
  rank: number;
}

export interface RegionRow {
  rank: number;
  region: string;
  players: number;
  avgElo: number;
  points: number;
}

/** Ism va hududni serverga yozadi (reyting jadvali uchun). */
export async function syncProfile(name: string, region: string): Promise<void> {
  await post('/api/leaderboard', { action: 'profile', name, region });
}

/** Serverda yig'ilgan tangalarni oladi (referal, admin grant, masala). */
export async function claimReferralCoins(): Promise<number> {
  const data = await post<{ ok?: boolean; coins?: number }>('/api/referral', { action: 'claim' });
  return data?.ok ? Math.max(0, Math.floor(Number(data.coins) || 0)) : 0;
}

/** Serverdagi PREMIUM holati (admin panel orqali berilgan obuna ham). */
export async function fetchPremiumStatus(): Promise<{ active: boolean; until: number }> {
  const data = await post<{ ok?: boolean; active?: boolean; until?: number }>('/api/premium', { action: 'status' });
  return {
    active: Boolean(data?.ok && data?.active),
    until: data?.ok ? Math.max(0, Number(data.until) || 0) : 0,
  };
}

/** Top ro'yxat: `region` berilsa — shu hududning eng kuchli 50 nafari. */
export async function fetchTop(region?: string): Promise<{ players: RatingRow[]; you: RatingYou | null }> {
  const data = await post<{ ok?: boolean; players?: RatingRow[]; you?: RatingYou | null }>('/api/leaderboard', {
    action: 'top',
    region: region || undefined,
  });
  if (!data?.ok) return { players: [], you: null };
  return { players: data.players ?? [], you: data.you ?? null };
}

/** Viloyatlar jangi: yig'ilgan ochko va o'rtacha ELO. */
export async function fetchRegionTable(): Promise<RegionRow[]> {
  const data = await post<{ ok?: boolean; regions?: RegionRow[] }>('/api/leaderboard', { action: 'regions' });
  return data?.ok ? (data.regions ?? []) : [];
}

export interface ArenaStanding {
  pid: string;
  name: string;
  region: string | null;
  points: number;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  streak: number;
  medal?: string | null;
}

export interface ArenaInfo {
  id: string;
  /** `daily` | `weekly` | `monthly` */
  kind?: 'daily' | 'weekly' | 'monthly' | string;
  name: string;
  startsAt: string;
  endsAt: string;
  durationMin: number;
  status: 'upcoming' | 'active' | 'finished';
  prizeElo: number;
  prizeCoins?: number[];
  prizeTitle: string | null;
  leftMs: number;
  serverNow: number;
  standings: ArenaStanding[];
  me: (ArenaStanding & { rank: number }) | null;
  joined: boolean;
}

export interface ArenaBadge {
  badge: string;
  place: number | null;
  awardedAt?: string | null;
}

/** Joriy yoki eng yaqin turnir, Oylik turnir + foydalanuvchi nishonlari. */
export async function fetchArena(): Promise<{
  ok: boolean;
  tournament: ArenaInfo | null;
  monthly: ArenaInfo | null;
  upcoming: ArenaInfo[];
  badges: ArenaBadge[];
}> {
  const data = await post<{
    ok?: boolean;
    tournament?: ArenaInfo | null;
    monthly?: ArenaInfo | null;
    upcoming?: ArenaInfo[];
    badges?: ArenaBadge[];
  }>('/api/tournament', { action: 'info' });
  if (!data?.ok) return { ok: false, tournament: null, monthly: null, upcoming: [], badges: [] };
  return {
    ok: true,
    tournament: data.tournament ?? null,
    monthly: data.monthly ?? null,
    upcoming: Array.isArray(data.upcoming) ? data.upcoming : [],
    badges: data.badges ?? [],
  };
}

/** Turnirga yozilish (bir marta; qayta chaqirish zarar qilmaydi). */
export async function joinArena(id: string, region: string): Promise<{ ok: boolean; message?: string }> {
  const data = await post<{ ok?: boolean; message?: string }>('/api/tournament', {
    action: 'join',
    tournament: id,
    region,
  });
  return { ok: Boolean(data?.ok), message: data?.message };
}

/** Arena: turnirdagi bo'sh raqibni topadi yoki navbatga turadi. */
export async function arenaMatch(id: string): Promise<{ ok: boolean; room?: { id: string }; message?: string }> {
  const data = await post<{ ok?: boolean; room?: { id: string }; message?: string }>('/api/pvp', {
    action: 'arena',
    tournament: id,
  });
  return { ok: Boolean(data?.ok), room: data?.room, message: data?.message };
}

/** Tugagan turnir natijasi («So‘nggi natijalar» bo‘limi, 72 soat). */
export interface ArenaResult {
  id: string;
  kind: 'daily' | 'weekly' | 'monthly' | string;
  name: string;
  startsAt: string;
  finishedAt: string;
  prizeElo: number;
  prizeCoins: number[];
  standings: ArenaStanding[];
}

/** Oxirgi 72 soatda tugagan Kunlik, Haftalik va Oylik turnirlar. */
export async function fetchRecentResults(): Promise<{ ok: boolean; results: ArenaResult[] }> {
  const data = await post<{ ok?: boolean; results?: ArenaResult[] }>('/api/tournament', { action: 'results' });
  return { ok: Boolean(data?.ok), results: data?.ok && Array.isArray(data.results) ? data.results : [] };
}
