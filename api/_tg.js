/**
 * Telegram Bot API yordamchilari (server tomonda).
 *
 * Token faqat `process.env.TELEGRAM_BOT_TOKEN` da turadi — brauzerga yoki
 * ilova bundle'iga hech qachon tushmaydi.
 */
import crypto from 'node:crypto';

/** Bot API chaqiruvi. Token berilmasa env'dan olinadi. */
export async function tgCall(method, payload = {}, token = process.env.TELEGRAM_BOT_TOKEN) {
  if (!token) return { ok: false, error: 'no-token', data: null };
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => null);
    return { ok: Boolean(data?.ok), error: data?.description ?? (res.ok ? null : `http-${res.status}`), data };
  } catch (err) {
    return { ok: false, error: String(err), data: null };
  }
}

/** Bot buyruqlar menyusi (guruh va shaxsiy chat uchun). */
export const BOT_COMMANDS = [
  { command: 'play', description: 'Guruhdagi do‘stlarni shashkaga chorlash' },
  { command: 'top', description: 'Guruhning Top-10 shashkachilari' },
  { command: 'stat', description: 'Mening reytingim va statistikam' },
  { command: 'turnir', description: 'Arena: kunlik, haftalik va oylik turnirlar' },
  { command: 'help', description: 'O‘yin qoidalari va yordam' },
  { command: 'start', description: 'O‘yinni ochish' },
];

let commandsDone = false;

/** Buyruqlar menyusini Telegram'ga bir marta yozadi (bot ishga tushganda). */
export async function ensureBotCommands(force = false) {
  if (commandsDone && !force) return true;
  const all = await tgCall('setMyCommands', { commands: BOT_COMMANDS });
  const groups = await tgCall('setMyCommands', {
    commands: BOT_COMMANDS,
    scope: { type: 'all_group_chats' },
  });
  commandsDone = Boolean(all.ok && groups.ok);
  return commandsDone;
}

/** Admin buyruqlari — FAQAT adminning shaxsiy chat scope'ida ko'rinadi. */
export const ADMIN_BOT_COMMANDS = [
  { command: 'export_puzzle', description: 'Masala JSON eksporti (admin)' },
  { command: 'export', description: 'Masalalar ro‘yxati (admin)' },
];

/** Admin chatiga eksport buyruqlarini qo'shadi; boshqa foydalanuvchilar ko'rmaydi. */
export async function ensureAdminCommands(chatId) {
  if (!chatId) return false;
  const res = await tgCall('setMyCommands', {
    commands: [...BOT_COMMANDS, ...ADMIN_BOT_COMMANDS],
    scope: { type: 'chat', chat_id: chatId },
  });
  return Boolean(res.ok);
}

let botUsername = '';

/** Botning @username'i (t.me havolalari uchun). */
export async function tgBotUsername() {
  const env = String(process.env.TELEGRAM_BOT_USERNAME || '').trim().replace(/^@/, '');
  if (env) return env;
  if (botUsername) return botUsername;
  const me = await tgCall('getMe');
  const name = me.ok ? String(me.data?.result?.username ?? '') : '';
  if (name) botUsername = name;
  return name || 'ShashkiProbot';
}

/**
 * Mini App `initData` imzosini tekshiradi.
 *
 * Formulalar (Telegram hujjati): secret = HMAC_SHA256("WebAppData", bot_token),
 * hash = HMAC_SHA256(secret, data_check_string). data_check_string — `hash`
 * dan boshqa maydonlar alifbo tartibida `key=value` ko‘rinishida, `\n` bilan.
 *
 * Natija: `{ user, authDate }` yoki imzo noto‘g‘ri/eskirgan bo‘lsa `null`.
 */
export function verifyInitData(initData, botToken = process.env.TELEGRAM_BOT_TOKEN, maxAgeSec = 86400) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');

  const checkString = [...params.entries()]
    .map(([key, value]) => `${key}=${value}`)
    .sort()
    .join('\n');

  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = crypto.createHmac('sha256', secret).update(checkString).digest();

  let given;
  try {
    given = Buffer.from(hash, 'hex');
  } catch {
    return null;
  }
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;

  const authDate = Number(params.get('auth_date') || 0);
  if (!authDate || Date.now() / 1000 - authDate > maxAgeSec) return null;

  let user = null;
  try {
    user = JSON.parse(params.get('user') || 'null');
  } catch {
    user = null;
  }
  if (!user?.id) return null;
  return { user, authDate };
}

/**
 * Yagona o'yinchi kaliti: faqat imzosi tekshirilgan Telegram foydalanuvchisi.
 *
 * `initData` yo'q yoki imzo noto'g'ri bo'lsa `null` — qurilma belgisi (pid)
 * bilan zaxira profil ochilmaydi.
 */
export function tgPlayer(initData) {
  const verified = initData ? verifyInitData(String(initData)) : null;
  const user = verified?.user;
  if (!user?.id) return null;
  const name =
    String([user.first_name, user.last_name].filter(Boolean).join(' '))
      .replace(/[\u0000-\u001f<>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40) || (user.username ? `@${user.username}` : 'O‘yinchi');
  return { telegramId: Number(user.id), pid: `tg:${user.id}`, userId: String(user.id), name };
}
