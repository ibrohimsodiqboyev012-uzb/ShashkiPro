/** `api/_coachAccess.js` — dev proksi va tip tekshiruvi uchun. */

export interface CoachQuota {
  allowed: boolean;
  code: string | null;
  used: number;
  limit: number;
  day?: string;
  free?: boolean;
  paid?: boolean;
}

export interface CoachAccess {
  allowed: boolean;
  premium: boolean;
  code: string | null;
  quota: CoachQuota | null;
}

export function coachAccess(payload: { initData?: string; pid?: string; extra?: boolean } | null | undefined): Promise<CoachAccess>;
