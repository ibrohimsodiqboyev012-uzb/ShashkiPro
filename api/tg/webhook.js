/**
 * POST /api/tg/webhook — Telegram bot webhook (Vercel funksiyasi).
 *
 * Vercel ko'p segmentli `/api/tg/webhook` yo'lini `api/[...route].js` ga
 * uzatmaydi, shuning uchun bu alohida funksiya fayli kerak.
 */
export { default } from '../_tgWebhook.js';
