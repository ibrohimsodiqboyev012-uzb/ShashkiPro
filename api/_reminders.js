/**
 * Kunlik eslatma: botga /start bosgan foydalanuvchilarga o‘yinga chorlov.
 *
 * Cron (`api/tg/cron.js`) chaqiradi. Har bir foydalanuvchiga kuniga bir marta,
 * 19:00 (Toshkent) dan keyin xabar yuboriladi. Matn har kuni o‘zgaradi
 * (bir nechta tayyor matndan navbatma-navbat tanlanadi). Bot shaxsiy chatga
 * yoza olmasa (bloklangan/o‘chirilgan), foydalanuvchi ro‘yxatdan chiqariladi.
 */
import {
  activeReminderUsers,
  deactivateReminderUser,
  markReminderSent,
  TASHKENT_OFFSET_MS,
  tashkentDate,
} from './_botdata.js';
import { tgCall } from './_tg.js';

/** Eslatma yuborish vaqti (Toshkent): 19:00. */
export const REMINDER_SEND_MINUTE = 19 * 60;

/** Kunlik eslatma matnlari — har kuni boshqasi yuboriladi. */
export const REMINDER_TEXTS = [
  [
    '♟ <b>Shashki Pro</b> — vaqt o‘yinga!',
    '',
    'Bugun shashka o‘ynab reytingingizni oshiring, kunlik masalani yeching va AI Ustoz bilan mashq qiling.',
    '',
    'Sizni o‘yinga chorlaymiz — pastdagi tugma bilan Mini App’ni oching!',
  ].join('\n'),
  [
    '⏰ <b>Shashka tanaffusi vaqti!</b>',
    '',
    'Bir partiya — fikrni charxlaydi. Do‘stlaringizni guruhda chaqiring yoki AI Ustoz bilan mashq qiling.',
    '',
    'Boshlash uchun tugmani bosing.',
  ].join('\n'),
  [
    '🧩 <b>Bugungi masala sizni kutmoqda!</b>',
    '',
    'Yangi chuqur kombinatsiyani yechib tanga yig‘ing. Siz buni uddalaysiz!',
    '',
    'Masalani ochish uchun tugmani bosing.',
  ].join('\n'),
  [
    '🏆 <b>Reytingingizni oshirish vaqti keldi!</b>',
    '',
    'PvP o‘ynab raqiblarni yenging, haftalik turnirda qatnashing yoki masalalar bilan mashq qiling.',
    '',
    'O‘yinga kirish uchun tugmani bosing.',
  ].join('\n'),
  [
    '♟ <b>Shashkachi, sizni sog‘indik!</b>',
    '',
    'Bugun kamida bitta mashq qilib, seriyangizni davom ettiring. Tangalar va AI Ustoz sizni kutmoqda.',
    '',
    'Mini App’ni ochish uchun tugmani bosing.',
  ].join('\n'),
  [
    '🔥 <b>Kunlik mashqni unutmadingizmi?</b>',
    '',
    'Bir necha daqiqa mashq — kelajakdagi g‘alabalarning boshlanishi. Bugungi masalani sinab ko‘ring!',
    '',
    'Boshlash uchun tugmani bosing.',
  ].join('\n'),
  [
    '♟ <b>Shashki Pro sizni o‘yinga chaqiradi!</b>',
    '',
    'Guruhda /play yozib do‘stlaringizni jangga chorlang yoki yangi masalalarni yeching.',
    '',
    'Pastdagi tugma orqali Mini App’ni oching.',
  ].join('\n'),
  [
    '⚡ <b>Yangi g‘alabalar vaqti keldi!</b>',
    '',
    'Bugun o‘z reytingingizni sinab ko‘ring: PvP, turnir yoki chuqur masalalar — hammasi bitta ilovada.',
    '',
    'O‘yinga kirish uchun tugmani bosing.',
  ].join('\n'),
];

/** Sana va foydalanuvchi bo‘yicha matn tanlaydi (ketma-ket kunlarda takrorlanmaydi). */
export function reminderTextFor(day, userId) {
  const dayNum = Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000) || 0;
  const shift = Number(String(userId ?? '').slice(-3)) || 0;
  const count = REMINDER_TEXTS.length;
  const index = (((dayNum % count) + shift) % count + count) % count;
  return REMINDER_TEXTS[index];
}

/** Telegram xatolari: bot foydalanuvchiga shaxsiy chatda yoza olmaydi. */
const GONE_ERRORS = [
  'chat not found',
  'bot was blocked',
  'bot is not a member',
  'bot was kicked',
  'user is deactivated',
  "can't initiate conversation",
  'peer_id_invalid',
];

function gone(error) {
  const text = String(error ?? '').toLowerCase();
  return GONE_ERRORS.some((needle) => text.includes(needle));
}

/**
 * Faol foydalanuvchilarga eslatma yuboradi.
 * `userIds` berilsa faqat o‘shalarga (sinov uchun), `force` vaqt darvozasini ochadi.
 */
export async function sendReminders({ day = tashkentDate(), limit = 500, userIds = null, force = false } = {}) {
  if (!force) {
    const local = new Date(Date.now() + TASHKENT_OFFSET_MS);
    const localMinute = local.getUTCHours() * 60 + local.getUTCMinutes();
    if (localMinute < REMINDER_SEND_MINUTE) return { ok: true, early: true, reminded: 0, failed: 0, errors: [] };
  }
  const base = String(process.env.TELEGRAM_WEBAPP_URL || '').trim().replace(/\/+$/, '');
  if (!base) return { ok: false, error: 'no-webapp-url', reminded: 0, failed: 0, errors: [] };

  const users = userIds ?? (await activeReminderUsers(day, limit));
  const replyMarkup = {
    inline_keyboard: [[{ text: '♟ O‘ynash', web_app: { url: base } }]],
  };
  const errors = [];
  let reminded = 0;
  let failed = 0;

  const CHUNK = 8;
  for (let i = 0; i < users.length; i += CHUNK) {
    await Promise.all(
      users.slice(i, i + CHUNK).map(async (userId) => {
        const sent = await tgCall('sendMessage', {
          chat_id: userId,
          text: reminderTextFor(day, userId),
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: replyMarkup,
        });
        if (sent.ok) {
          reminded += 1;
          await markReminderSent(userId, day);
          return;
        }
        failed += 1;
        if (gone(sent.error)) {
          await deactivateReminderUser(userId);
        } else if (errors.length < 10) {
          errors.push({ userId, error: String(sent.error ?? 'send-failed') });
        }
      }),
    );
  }

  return { ok: true, reminded, failed, errors };
}
