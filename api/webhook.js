/**
 * POST /api/webhook — Telegram bot webhook (qisqa yo‘l).
 *
 * Asosiy kod `api/tg/webhook.js` da. Bu fayl o‘sha handlerni qayta eksport
 * qiladi, shuning uchun ikkala manzil ham ishlaydi:
 *   https://<domen>/api/tg/webhook
 *   https://<domen>/api/webhook
 */
export { default, verifyInitData } from './tg/webhook.js';
