#!/usr/bin/env node
/**
 * Telegram botini to'liq sozlaydi (BotFather'da qo'lda ish qilmaslik uchun):
 * webhook + menyu tugmasi + buyruqlar + qisqa/uzun tavsif.
 * `scripts/tg-setup.sh` ning Node nusxasi (bash/WSL ishlamagan muhit uchun).
 *
 * Qiymatlar `.env` dan o'qiladi (yoki muhit o'zgaruvchisidan):
 *   TELEGRAM_BOT_TOKEN, TELEGRAM_WEBAPP_URL, TELEGRAM_WEBHOOK_SECRET
 *
 * Token hech qachon ekranga chiqarilmaydi.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** `--admin-chat`: botga yozgan odamning chat id'sini topib `.env` ga yozadi. */
const ADMIN_CHAT_ONLY = process.argv.includes('--admin-chat');

function readEnv() {
  const out = {};
  let text = '';
  try {
    text = readFileSync(resolve(ROOT, '.env'), 'utf8');
  } catch {
    return out;
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

const env = { ...readEnv(), ...process.env };
const TOKEN = (env.TELEGRAM_BOT_TOKEN || '').trim();
const WEBAPP = (env.TELEGRAM_WEBAPP_URL || '').trim().replace(/\/+$/, '');
const SECRET = (env.TELEGRAM_WEBHOOK_SECRET || '').trim();

const fail = (msg) => {
  console.error(`XATO: ${msg}`);
  process.exit(1);
};

if (!TOKEN) fail("TELEGRAM_BOT_TOKEN yo'q (@BotFather → /newbot).");
if (!ADMIN_CHAT_ONLY) {
  if (!WEBAPP) fail("TELEGRAM_WEBAPP_URL yo'q (masalan https://shashki-pro.vercel.app).");
  if (!WEBAPP.startsWith('https://')) fail("TELEGRAM_WEBAPP_URL https:// bilan boshlanishi shart.");
  if (!SECRET) fail("TELEGRAM_WEBHOOK_SECRET yo'q.");
}

const auth = TOKEN.split(':')[0];
console.log(`bot id: ${auth}  token: ***${TOKEN.slice(-4)}${ADMIN_CHAT_ONLY ? '' : `  webapp: ${WEBAPP}`}`);

async function call(method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
  });
  const data = await res.json().catch(() => ({ ok: false, description: 'javob JSON emas' }));
  return { status: res.status, data };
}

function report(label, result) {
  const { status, data } = result;
  if (!data.ok) {
    console.error(`${label}: XATO (HTTP ${status}) → ${data.description || 'noma’lum'}`);
    return false;
  }
  console.log(`${label}: ok`);
  if (data.result !== undefined && data.result !== true) {
    const text = JSON.stringify(data.result);
    console.log(`   ${text.length > 600 ? `${text.slice(0, 600)}…` : text}`);
  }
  return true;
}

/** `TELEGRAM_WEBAPP_SHORT_NAME` dan faqat nomni oladi (havola bo‘lsa ham). */
function shortName(raw, botUsername) {
  const cut = String(raw || '')
    .trim()
    .replace(/^https?:\/\/[^/]+\/?/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = cut.split(/[/?#]/).filter(Boolean);
  if (parts.length && botUsername && parts[0].toLowerCase() === botUsername.toLowerCase()) parts.shift();
  return parts[0] || 'app';
}

const WEBHOOK = `${WEBAPP}/api/tg/webhook`;

const SHORT_DESCRIPTION =
  'Rus shashkasi akademiyasi: 9 750+ partiya, 7 000 ta masala, debyutlar kutubxonasi va AI Ustoz';

const DESCRIPTION = [
  '♟️ Rus shashkasi akademiyasi — Shashki Pro.',
  '',
  '9 750+ partiya, 7 000 ta masala, debyutlar kutubxonasi va AI Ustoz.',
  'Mashq qiling, o‘rganing va har bir partiyani tahlil qiling — hammasi bitta ilovada.',
  '',
  'Boshlash uchun «♟ O‘ynash» tugmasini bosing.',
].join('\n');

console.log(`\n1/6  setWebhook → ${WEBHOOK}`);
if (ADMIN_CHAT_ONLY) {
  await adminChat();
  process.exit(0);
}
const hook = await call('setWebhook', {
  url: WEBHOOK,
  secret_token: SECRET,
  allowed_updates: ['message', 'callback_query', 'my_chat_member', 'chat_member', 'poll_answer'],
});
if (!report('setWebhook', hook)) process.exit(1);

console.log('\n2/6  getWebhookInfo');
report('getWebhookInfo', await call('getWebhookInfo'));

console.log('\n3/6  setChatMenuButton (♟ O‘ynash)');
report(
  'setChatMenuButton',
  await call('setChatMenuButton', {
    menu_button: { type: 'web_app', text: '♟ O‘ynash', web_app: { url: WEBAPP } },
  }),
);

console.log('\n4/6  setMyCommands');
report(
  'setMyCommands',
  await call('setMyCommands', {
    commands: [
      { command: 'play', description: 'Guruhdagi do‘stlarni shashkaga chorlash' },
      { command: 'masala', description: 'Bugungi taktik shashka masalasi' },
      { command: 'top', description: 'Guruhning Top-10 shashkachilari' },
      { command: 'stat', description: 'Mening reytingim va statistikam' },
      { command: 'turnir', description: 'Haftalik arena turniri' },
      { command: 'help', description: 'O‘yin qoidalari va yordam' },
      { command: 'start', description: 'O‘yinni ochish' },
    ],
  }),
);
report(
  'setMyCommands (guruh)',
  await call('setMyCommands', {
    scope: { type: 'all_group_chats' },
    commands: [
      { command: 'play', description: 'Guruhdagi do‘stlarni shashkaga chorlash' },
      { command: 'masala', description: 'Bugungi taktik shashka masalasi' },
      { command: 'top', description: 'Guruhning Top-10 shashkachilari' },
      { command: 'stat', description: 'Mening reytingim va statistikam' },
      { command: 'turnir', description: 'Haftalik arena turniri' },
      { command: 'help', description: 'O‘yin qoidalari va yordam' },
    ],
  }),
);

console.log('\n5/6  setMyShortDescription');
report('setMyShortDescription', await call('setMyShortDescription', { short_description: SHORT_DESCRIPTION }));

console.log('\n6/6  setMyDescription');
report('setMyDescription', await call('setMyDescription', { description: DESCRIPTION }));

console.log('\n--- tekshirish ---');
report('getMyCommands', await call('getMyCommands'));
report('getMyShortDescription', await call('getMyShortDescription'));
report('getMyDescription', await call('getMyDescription'));

console.log('\n--- bot sozlamalari ---');
const me = await call('getMe');
if (me.data?.ok) {
  console.log(
    me.data.result?.can_read_all_group_messages
      ? 'guruh xabarlari: ochiq ✓ (privacy Disabled)'
      : 'guruh xabarlari: yopiq ✗ — BotFather → /setprivacy → Disable, keyin botni guruhdan chiqarib qayta qo‘shing.',
  );
}
const username = me.data?.result?.username || String(env.TELEGRAM_BOT_USERNAME || '').trim() || '<bot>';
const appName = shortName(env.TELEGRAM_WEBAPP_SHORT_NAME, username);
console.log(`Mini App havolasi: https://t.me/${username}/${appName}?startapp=join_<id>`);
console.log(
  appName === 'app'
    ? 'Diqqat: bu nom BotFather’da ro‘yxatdan o‘tgan bo‘lishi kerak (BotFather → /newapp).'
    : `Diqqat: «${appName}» nomi BotFather’da ro‘yxatdan o‘tgan bo‘lishi kerak.`,
);

console.log(
  '\ntayyor. Vercel env: TELEGRAM_BOT_TOKEN, TELEGRAM_WEBAPP_URL, TELEGRAM_WEBHOOK_SECRET, GEMINI_API_KEY, GROQ_API_KEY',
);

/**
 * Chat id'ni topadi: webhook vaqtincha o'chiriladi, `getUpdates` o'qiladi,
 * keyin webhook qaytariladi. Botga oldin `/start` yozilgan bo'lishi kerak.
 */
async function adminChat() {
  console.log('webhook vaqtincha o‘chiriladi…');
  await call('deleteWebhook', { drop_pending_updates: false });

  const res = await call('getUpdates', { limit: 100, allowed_updates: ['message'] });
  const updates = Array.isArray(res.data?.result) ? res.data.result : [];
  const chats = updates
    .map((u) => u?.message?.chat)
    .filter((chat) => chat && (chat.type === 'private' || chat.type === 'group' || chat.type === 'supergroup'));
  const last = chats[chats.length - 1];

  if (!last) {
    console.error(
      'XATO: botga yozilgan xabar topilmadi. Telegramda botga /start yozing, keyin bu buyruqni qayta ishlating.',
    );
  } else {
    const name = [last.first_name, last.last_name].filter(Boolean).join(' ') || last.title || '';
    console.log(`chat id: ${last.id}  (${last.type}${name ? `, ${name}` : ''})`);
    writeEnv('TELEGRAM_ADMIN_CHAT_ID', String(last.id));
    console.log('.env ga TELEGRAM_ADMIN_CHAT_ID yozildi. Vercel’da ham shu nom bilan qo‘shing.');
  }

  if (WEBAPP && SECRET) {
    const hook = await call('setWebhook', {
      url: `${WEBAPP}/api/tg/webhook`,
      secret_token: SECRET,
      allowed_updates: ['message', 'callback_query', 'my_chat_member', 'chat_member', 'poll_answer'],
    });
    report('setWebhook (qaytarildi)', hook);
  } else {
    console.log('WEBAPP/SECRET yo‘q — webhook qaytarilmadi. `node scripts/tg-setup.mjs` ni ishlating.');
  }
}

/** `.env` fayldagi qiymatni almashtiradi yoki oxiriga qo'shadi. */
function writeEnv(key, value) {
  const file = resolve(ROOT, '.env');
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    text = '';
  }
  const line = `${key}=${value}`;
  const pattern = new RegExp(`^${key}=.*$`, 'm');
  const next = pattern.test(text)
    ? text.replace(pattern, line)
    : `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`;
  writeFileSync(file, next, 'utf8');
}
