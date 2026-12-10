/**
 * POST /api/tg/webhook — Telegram bot webhook (Vercel serverless).
 *
 * Vercel → Environment Variables:
 *   TELEGRAM_BOT_TOKEN       (@BotFather bergan token) — majburiy
 *   TELEGRAM_WEBAPP_URL      (https://<domen>) — o‘yin Mini App manzili
 *   TELEGRAM_WEBHOOK_SECRET  (scripts/tg-setup.sh bilan bir xil qiymat)
 *
 * Webhook'ni o‘rnatish: `bash scripts/tg-setup.sh` (tekshirish: getWebhookInfo).
 */
import { tgCall, verifyInitData } from '../_tg.js';


const START_TEXT = [
  '♟️ <b>Shashki Pro</b> — rus shashkasi akademiyasi.',
  '',
  'O‘yin, 7000+ masala, real PDN bazasi va AI ustoz — hammasi bitta ilovada.',
  'Pastdagi tugma orqali oching.',
].join('\n');

const HELP_TEXT = [
  '<b>Buyruqlar</b>',
  '/start — o‘yinni ochish',
  '/help — yordam',
  '',
  'Mini App ichida AI ustozga pozitsiya yoki rasm yuborishingiz mumkin.',
].join('\n');

function playKeyboard(url) {
  return { inline_keyboard: [[{ text: '♟ O‘yinni boshlash', web_app: { url } }]] };
}

async function reply(chatId, text, url) {
  const payload = { chat_id: chatId, text, parse_mode: 'HTML', disable_web_page_preview: true };
  if (url) payload.reply_markup = playKeyboard(url);
  await tgCall('sendMessage', payload);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ ok: false });
    return;
  }
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET || '';
  if (secret && req.headers['x-telegram-bot-api-secret-token'] !== secret) {
    res.status(403).json({ ok: false });
    return;
  }

  const update = req.body && typeof req.body === 'object' ? req.body : {};
  const message = update.message || update.edited_message;
  const text = typeof message?.text === 'string' ? message.text : '';
  const chatId = message?.chat?.id;

  if (chatId && text) {
    const command = text.trim().split(/\s+/)[0].replace(/@.*$/, '').toLowerCase();
    const url = String(process.env.TELEGRAM_WEBAPP_URL || '').trim().replace(/\/+$/, '');
    if (!url) {
      await reply(chatId, '⚙️ Ilova manzili sozlanmagan (TELEGRAM_WEBAPP_URL).', null);
    } else if (command === '/help') {
      await reply(chatId, HELP_TEXT, url);
    } else {
      await reply(chatId, START_TEXT, url);
    }
  }

  // Telegram qayta yubormasligi uchun har doim 200.
  res.status(200).json({ ok: true });
}

/** Mini App ichida foydalanuvchini aniqlash uchun keyingi qadamda ishlatiladi. */
export { verifyInitData };
