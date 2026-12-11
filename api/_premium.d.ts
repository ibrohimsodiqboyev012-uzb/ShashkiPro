/** `api/_premium.js` — dev proksi va tip tekshiruvi uchun. */

export interface PremiumKey {
  key: string;
  who: string;
  tg: boolean;
}

export interface PremiumStatus {
  active: boolean;
  key: string | null;
  until: number;
}

export function premiumKey(body: { initData?: string; pid?: string } | null | undefined): PremiumKey | null;

export function premiumUntil(key: string | null): Promise<number>;

export function grantUntil(key: string, until: number): Promise<number>;

export function grantPremium(body: unknown, days: number): Promise<number>;

export function premiumStatus(body: unknown): Promise<PremiumStatus>;
