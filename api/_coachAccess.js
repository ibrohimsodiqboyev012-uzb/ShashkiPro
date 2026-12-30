/**
 * Ustoz AI ruxsati: PREMIUM cheksiz, bepul foydalanuvchiga kuniga 1 ta.
 */
import { premiumStatus } from './_premium.js';
import { consumeCoachQuota } from './_coachQuota.js';

export async function coachAccess(payload) {
  const premium = await premiumStatus(payload);
  if (premium.active) return { allowed: true, premium: true, code: null, quota: null };
  const quota = await consumeCoachQuota(payload?.initData, payload?.extra === true);
  if (quota.allowed) return { allowed: true, premium: false, code: null, quota };
  return { allowed: false, premium: false, code: quota.code ?? 'premium', quota };
}
