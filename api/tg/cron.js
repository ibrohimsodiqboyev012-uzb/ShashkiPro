/**
 * GET /api/tg/cron — kunlik masala (Vercel cron).
 *
 * Vercel ko'p segmentli `/api/tg/cron` yo'lini `api/[...route].js` ga
 * uzatmaydi, shuning uchun bu alohida funksiya fayli kerak.
 */
export { default } from '../_cron.js';
