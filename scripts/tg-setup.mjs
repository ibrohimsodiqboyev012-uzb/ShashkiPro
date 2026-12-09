#!/usr/bin/env node
/**
 * Telegram botini ulaydi: webhook + "O'ynash" menyu tugmasi + buyruqlar.
 * `scripts/tg-setup.sh` ning Node nusxasi (bash/WSL ishlamagan muhit uchun).
 *
 * Qiymatlar `.env` dan o'qiladi (yoki muhit o'zgaruvchisidan):
 *   TELEGRAM_BOT_TOKEN, TELEGRAM_WEBAPP_URL, TELEGRAM_WEBHOOK_SECRET
 *
 * Token hech qachon ekranga chiqarilmaydi.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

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
if (!WEBAPP) fail("TELEGRAM_WEBAPP_URL yo'q (masalan https://shashki-pro.vercel.app).");
if (!WEBAPP.startsWith('https://')) fail("TELEGRAM_WEBAPP_URL https:// bilan boshlanishi shart.");
if (!SECRET) fail("TELEGRAM_WEBHOOK_SECRET yo'q.");

const auth = TOKEN.split(':')[0];
console.log(`bot id: ${auth}  token: ***${TOKEN.slice(-4)}  webapp: ${WEBAPP}`);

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

const WEBHOOK = `${WEBAPP}/api/tg/webhook`;

console.log(`\n1/4  setWebhook → ${WEBHOOK}`);
const hook = await call('setWebhook', {
  url: WEBHOOK,
  secret_token: SECRET,
  allowed_updates: ['message'],
});
if (!report('setWebhook', hook)) process.exit(1);

console.log('\n2/4  getWebhookInfo');
report('getWebhookInfo', await call('getWebhookInfo'));

console.log("\n3/4  setChatMenuButton (O'ynash)");
report(
  'setChatMenuButton',
  await call('setChatMenuButton', {
    menu_button: { type: 'web_app', text: "O'ynash", web_app: { url: WEBAPP } },
  }),
);

console.log('\n4/4  setMyCommands');
report(
  'setMyCommands',
  await call('setMyCommands', {
    commands: [
      { command: 'start', description: "O'yinni ochish" },
      { command: 'help', description: 'Yordam' },
    ],
  }),
);

console.log(
  "\ntayyor. Vercel env: TELEGRAM_BOT_TOKEN, TELEGRAM_WEBAPP_URL, TELEGRAM_WEBHOOK_SECRET, GEMINI_API_KEY, GROQ_API_KEY",
);
