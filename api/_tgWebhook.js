/**
 * POST /api/tg/webhook — Telegram bot webhook (Vercel serverless).
 *
 * Vercel → Environment Variables:
 *   TELEGRAM_BOT_TOKEN       (@BotFather bergan token) — majburiy
 *   TELEGRAM_WEBAPP_URL      (https://<domen>) — o'yin Mini App manzili
 *   TELEGRAM_WEBHOOK_SECRET  (scripts/tg-setup.sh bilan bir xil qiymat)
 *
 * Buyruqlar: /play, /top, /stat, /help, /start.
 * Guruhlar `tg_groups` jadvalida saqlanadi; kunlik masala `api/tg/cron.js` da
 * har kuni 09:00 (Toshkent) avtomatik yuboriladi — qo'lda buyruq yo'q.
 *
 * Webhook'ni o'rnatish: `bash scripts/tg-setup.sh` (tekshirish: getWebhookInfo).
 */
import {
  botStartApp,
  deactivateGroup,
  ensureDailyPuzzle,
  esc,
  groupPlayers,
  puzzleAnswer,
  puzzleById,
  puzzlePollById,
  recordPuzzleAnswer,
  registerReminderUser,
  saveChallenge,
  saveGroup,
  saveGroupPlayer,
  saveUser,
  startAppUrl,
  titleOf,
  userNames,
} from './_botdata.js';
import { acceptChallengeRoom, createChallengeRoom, globalTop, playerStats, ratingsFor } from './_pvp.js';
import { bindReferrer, creditCoins, userExists } from './_referral.js';
import { currentTournament, maintain, tournamentView } from './_tournament.js';
import { isAdmin } from './_codes.js';
import {
  allExportPuzzles,
  difficultyLabel,
  exportPuzzleJson,
  winMovesFor,
} from './_puzzleExport.js';
import { allTraps, exportTrapJson } from './_openingTraps.js';
import { ensureAdminCommands, ensureBotCommands, tgBotUsername, tgCall, verifyInitData } from './_tg.js';

const START_TEXT = [
  '♟️ <b>Shashki Pro</b> — rus shashkasi akademiyasi.',
  '',
  '<b>Qanday o‘ynaladi</b>',
  '1. Guruhda /play yozing — bot jang yaratadi.',
  '2. «⚪ Oq dona bilan o‘ynash» tugmasini bosing.',
  '3. Mini App ochiladi — partiya o‘zi boshlanadi.',
  '',
  '<b>Buyruqlar</b>',
  '/play — guruhda jang yaratish',
  '/top — reyting jadvali',
  '/stat — mening reytingim',
  '/turnir — haftalik arena turniri',
  '/help — qo‘llanma',
].join('\n');

/** Aniq buyruqlar ro‘yxati. Boshqa `/...` matnlar buyruq sifatida qabul qilinmaydi. */
const KNOWN_COMMANDS = {
  '/play': 'play',
  '/top': 'top',
  '/stat': 'stat',
  '/stats': 'stat',
  '/turnir': 'turnir',
  '/tournament': 'turnir',
  '/help': 'help',
  '/start': 'start',
  '/export_puzzle': 'export_puzzle',
  '/export': 'export',
};

/**
 * Matnni buyruqqa ajratadi. `/help@BotName` ham `/help` deb o‘qiladi.
 * Noma’lum `/...` matnda `isCommand: true, name: null` qaytadi.
 */
export function parseBotCommand(text) {
  const raw = String(text ?? '').trim();
  if (!raw.startsWith('/')) return { isCommand: false, command: '', name: null };
  const command = raw.split(/\s+/)[0].replace(/@.*$/, '').toLowerCase();
  return { isCommand: true, command, name: KNOWN_COMMANDS[command] ?? null };
}

const HELP_TEXT = [
  '<b>📖 Yordam — rus shashkasi</b>',
  '',
  '• Oq tomon birinchi yuradi.',
  '• Urish majburiy: olish imkoni bo‘lsa, olish shart.',
  '• Urish ketma-ket davom etadi: yana urish mumkin bo‘lsa, navbat o‘tmaydi.',
  '• Oxirgi qatorga yetgan tosh damka bo‘ladi va istalgan masofaga yuradi.',
  '• Maqsad: raqibning hamma toshini olish yoki uni yurishsiz qoldirish.',
  '',
  '<b>Guruhda o‘ynash</b>',
  '/play — bot jang yaratadi va Mini App havolasini beradi.',
  'Havolani bosgan birinchi o‘yinchi oq dona bilan kiradi.',
  '',
  '<b>Buyruqlar</b>',
  '/play — guruhdagi do‘stlarni shashkaga chorlash',
  '/top — guruhning Top-10 shashkachilari',
  '/stat — mening reytingim va statistikam',
  '/turnir — haftalik arena turniri',
  '/help — shu yordam',
].join('\n');

const MEDALS = ['🥇', '🥈', '🥉'];
/** Kunlik masala to'g'ri yechilganda mini app hisobiga qo'shiladigan tanga. */
const PUZZLE_REWARD_COINS = 10;

function fullName(from) {
  const name = [from?.first_name, from?.last_name].filter(Boolean).join(' ').trim();
  return name || (from?.username ? `@${from.username}` : 'O‘yinchi');
}

function webappUrl() {
  return String(process.env.TELEGRAM_WEBAPP_URL || '').trim().replace(/\/+$/, '');
}

/**
 * `TELEGRAM_WEBAPP_SHORT_NAME` qiymati `app`, `bot/app` yoki to‘liq havola
 * (`https://t.me/bot/app`) bo‘lishi mumkin — hammasidan faqat nom olinadi.
 */
function miniAppShortName(raw, username) {
  const cut = String(raw || '')
    .trim()
    .replace(/^https?:\/\/[^/]+\/?/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = cut.split(/[/?#]/).filter(Boolean);
  if (parts.length && username && parts[0].toLowerCase() === String(username).toLowerCase()) parts.shift();
  return parts[0] || 'app';
}

/**
 * Telegram Mini App direct link: `t.me/<bot>/<app>?startapp=<param>`.
 * Bu havola Mini App’ni Telegram ichida ochadi (brauzer emas).
 */
async function miniAppLink(param = '') {
  const username = await tgBotUsername();
  const app = miniAppShortName(process.env.TELEGRAM_WEBAPP_SHORT_NAME, username);
  const query = param ? `?startapp=${encodeURIComponent(param)}` : '';
  return `https://t.me/${username}/${app}${query}`;
}

/**
 * Mini App tugmasi. Guruhda `web_app` tugmasi ishlamaydi, shuning uchun
 * u yerda t.me havolasi (`url`) ishlatiladi.
 */
async function miniAppKeyboard(isGroup, startParam = '') {
  if (isGroup) {
    return { inline_keyboard: [[{ text: '♟ Mini App’ni ochish', url: await miniAppLink(startParam) }]] };
  }
  const base = webappUrl();
  if (!base) return undefined;
  return { inline_keyboard: [[{ text: '♟ Mini App’ni ochish', web_app: { url: base } }]] };
}

async function reply(chatId, text, extra = {}) {
  return tgCall('sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...extra,
  });
}

async function answerCallback(id, text, alert = false) {
  await tgCall('answerCallbackQuery', { callback_query_id: id, text, show_alert: alert });
}

/* --- Buyruqlar ------------------------------------------------------------ */

function isGroupChat(chat) {
  return chat?.type === 'group' || chat?.type === 'supergroup';
}

/** `/start ref_<id>` havolasidan taklif qiluvchi id sini oladi. */
function startReferralId(text) {
  const parts = String(text ?? '').trim().split(/\s+/);
  if (!/^\/start(@\w+)?$/i.test(parts[0] ?? '')) return '';
  const m = (parts[1] ?? '').match(/^ref_(\d{1,20})$/i);
  return m ? m[1] : '';
}

/**
 * /start: referal faqat 100% yangi foydalanuvchiga biriktiriladi.
 * Avval botga kirgan yoki ilovani ochgan odamga bonus berilmaydi.
 */
async function cmdStart(message, firstSeen = false) {
  const isGroup = isGroupChat(message.chat);
  const keyboard = await miniAppKeyboard(isGroup);
  const from = message.from ?? {};
  const admin = !isGroup && isAdminUser(from);
  const ref = startReferralId(message.text);
  let note = '';
  if (ref && from.id && !from.is_bot) {
    if (!firstSeen) {
      note = '\n\nℹ️ Siz botdan avval foydalanganingiz uchun referal bonusi faollashtirilmadi.';
    } else if (String(from.id) !== ref && (await bindReferrer(from.id, ref))) {
      note = '\n\n🎁 Referal qabul qilindi. Birinchi partiyani tugatgach +50 tanga olasiz.';
    }
  }
  let markup = keyboard ? { reply_markup: keyboard } : {};
  if (admin) {
    // Admin tugmasi faqat adminning shaxsiy chatida ko'rinadi.
    const rows = [...(keyboard?.inline_keyboard ?? [])];
    rows.push([{ text: '📥 Masala JSON eksporti', callback_data: 'xp:p:0' }]);
    rows.push([{ text: '🪤 Tuzoqli debyutlar (JSON)', callback_data: 'xt:p:0' }]);
    markup = { reply_markup: { inline_keyboard: rows } };
    note += '\n\n🛠 Admin: /export — masala JSON eksporti';
    ensureAdminCommands(message.chat.id).catch(() => false);
  }
  await reply(message.chat.id, START_TEXT + note, markup);
}

async function cmdHelp(message) {
  const keyboard = await miniAppKeyboard(isGroupChat(message.chat));
  await reply(message.chat.id, HELP_TEXT, keyboard ? { reply_markup: keyboard } : {});
}

async function cmdPlay(message) {
  const chat = message.chat;
  const from = message.from ?? {};
  if (!from.id || from.is_bot) return;
  const name = fullName(from);

  if (!isGroupChat(chat)) {
    const keyboard = await miniAppKeyboard(false);
    await reply(
      chat.id,
      [
        '♟ Jangni boshlash uchun Mini App’ni oching.',
        'Do‘stlaringiz bilan o‘ynash uchun guruhda /play yozing — bot jang yaratadi.',
      ].join('\n'),
      keyboard ? { reply_markup: keyboard } : {},
    );
    return;
  }

  // Chaqiruvchi qora dona bilan o‘ynaydi; oq o‘rindiq raqib uchun bo‘sh qoladi.
  const room = await createChallengeRoom({ userId: from.id, name, minutes: 5, inc: 3, side: 'black' });
  const link = await miniAppLink(`join_${room.id}`);

  const text = [
    '♟ <b>Shashka O‘yini</b> — Yangi jang!',
    `⚫ Qora dona: <b>${esc(name)}</b>`,
    '⚪ Oq dona: Kutilmoqda...',
    '👇 O‘yinga kirish uchun tugmani bosing:',
  ].join('\n');

  const sent = await reply(chat.id, text, {
    reply_markup: {
      inline_keyboard: [[{ text: '⚪ Oq dona bilan o‘ynash (Mini App)', url: link }]],
    },
  });

  await saveChallenge({
    roomId: room.id,
    chatId: chat.id,
    messageId: sent.data?.result?.message_id ?? null,
    challengerId: from.id,
    challengerName: name,
  });
}

async function cmdTournament(message) {
  await maintain();
  const tournament = await currentTournament();
  const view = await tournamentView(tournament, null);
  if (!view) {
    await reply(message.chat.id, '🏟 Hozircha turnir yo‘q. Tez orada yangilanadi.');
    return;
  }
  const status =
    view.status === 'active' ? '🔴 Jonli — hozir o‘ynang!' : view.status === 'upcoming' ? '⏳ Boshlanmagan' : '✅ Tugagan';
  const when = new Date(Date.parse(view.startsAt) + 5 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 16)
    .replace('T', ' ');
  const text = [
    `🏟 <b>${esc(view.name)}</b>`,
    status,
    `Boshlanish: ${when} (Toshkent) · ${view.durationMin} daqiqa`,
    '',
    'G‘alaba +3 · durang +1 · ketma-ket 2 g‘alabadan keyin +4 🔥',
    `Sovrin: +${view.prizeElo} ELO va «👑 Hafta Chempioni» nishoni`,
  ].join('\n');
  const link = await botStartApp('tournament');
  await reply(message.chat.id, text, {
    reply_markup: { inline_keyboard: [[{ text: '🏟 Turnirga kirish', url: link }]] },
  });
}

async function cmdStat(message) {
  const stats = await playerStats(message.from.id);
  const percent = stats.games > 0 ? Math.round((stats.wins / stats.games) * 100) : 0;
  const text = [
    `📊 <b>${esc(fullName(message.from))}</b>`,
    '',
    `ELO: <b>${stats.elo}</b>`,
    `Unvon: <b>${titleOf(stats.elo)}</b>`,
    `Partiya: ${stats.games}`,
    `G‘alaba: ${stats.wins} · Mag‘lubiyat: ${stats.losses} · Durrang: ${stats.draws}`,
    `G‘alaba foizi: ${percent}%`,
  ].join('\n');
  await reply(message.chat.id, text);
}

async function cmdTop(message) {
  const chat = message.chat;
  const isGroup = chat.type === 'group' || chat.type === 'supergroup';

  if (!isGroup) {
    const rows = await globalTop(10);
    const names = await userNames(rows.map((r) => r.userId));
    const lines = rows.map((row, i) => {
      const name = names.get(String(row.userId)) || `ID ${row.userId}`;
      const place = MEDALS[i] || `${i + 1}.`;
      return `${place} ${esc(name)} — <b>${row.elo}</b> ELO`;
    });
    await reply(
      chat.id,
      ['🏆 <b>Shashki Pro — Top-10</b>', '', ...(lines.length ? lines : ['Hali reytingli partiya yo‘q. /play bilan boshlang!'])].join('\n'),
    );
    return;
  }

  const players = await groupPlayers(chat.id);
  const ratings = await ratingsFor(players.map((p) => p.userId));
  const rows = players
    .map((p) => {
      const rating = ratings.get(`tg:${p.userId}`);
      return rating && rating.games > 0 ? { name: p.name || `ID ${p.userId}`, ...rating } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.elo - a.elo)
    .slice(0, 10);

  const lines = rows.map((row, i) => {
    const place = MEDALS[i] || `${i + 1}.`;
    return `${place} ${esc(row.name)} — <b>${row.elo}</b> ELO (${row.games} partiya)`;
  });
  const title = chat.title ? esc(chat.title) : 'Guruh';
  await reply(
    chat.id,
    [
      `🏆 <b>${title} — Top-10</b>`,
      '',
      ...(lines.length ? lines : ['Bu guruhda hali reytingli partiya yo‘q. /play bilan boshlang!']),
    ].join('\n'),
  );
}

/* --- Admin: masala JSON eksporti ----------------------------------------- */

const EXPORT_PAGE_SIZE = 6;

function isAdminUser(from) {
  return Boolean(from && !from.is_bot && isAdmin(from.id));
}

/** Admin panel: masalalar ro'yxati va har biri uchun «📥 JSON olish» tugmasi. */
function buildExportPanel(pageIndex = 0) {
  const rows = allExportPuzzles();
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / EXPORT_PAGE_SIZE));
  const page = Math.min(Math.max(0, Number(pageIndex) || 0), totalPages - 1);
  const slice = rows.slice(page * EXPORT_PAGE_SIZE, (page + 1) * EXPORT_PAGE_SIZE);
  const lines = [
    '📥 <b>Masala JSON eksporti</b>',
    '',
    `Jami: <b>${total}</b> ta masala · Sahifa <b>${page + 1}/${totalPages}</b>`,
    'Tugmani bosing yoki <code>/export_puzzle &lt;id&gt;</code> yozing.',
    '',
  ];
  const keyboard = [];
  slice.forEach((row, i) => {
    lines.push(
      `${page * EXPORT_PAGE_SIZE + i + 1}. <code>${esc(row.id)}</code> — ${difficultyLabel(row.level)} · ${winMovesFor(row)} yurish`,
    );
    keyboard.push([{ text: `📥 JSON olish · ${row.id}`, callback_data: `xp:e:${row.id}` }]);
  });
  const nav = [];
  if (page > 0) nav.push({ text: '⬅️ Oldingi', callback_data: `xp:p:${page - 1}` });
  if (page < totalPages - 1) nav.push({ text: 'Keyingi ➡️', callback_data: `xp:p:${page + 1}` });
  if (nav.length) keyboard.push(nav);
  keyboard.push([{ text: '🪤 Tuzoqli debyutlar (JSON)', callback_data: 'xt:p:0' }]);
  return { text: lines.join('\n'), reply_markup: { inline_keyboard: keyboard } };
}

async function sendJsonDocument(chatId, id, json) {
  const token = process.env.TELEGRAM_BOT_TOKEN || '';
  if (!token) return { ok: false, error: 'no-token' };
  try {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('caption', `📥 ${id} — masala JSON`);
    form.append('document', new Blob([json], { type: 'application/json' }), `${id}.json`);
    const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: 'POST',
      body: form,
    });
    const data = await res.json().catch(() => null);
    return { ok: Boolean(data?.ok), data };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

/** Bitta masala JSON ini yuboradi: qisqa bo'lsa code block, uzun bo'lsa .json fayl. */
async function sendPuzzleExport(chatId, rawId) {
  const id = String(rawId ?? '').trim().split(/\s+/)[0] ?? '';
  if (!id) {
    const panel = buildExportPanel(0);
    await reply(chatId, panel.text, { reply_markup: panel.reply_markup });
    return;
  }
  const puzzle = exportPuzzleJson(id);
  if (!puzzle) {
    await reply(chatId, `❌ Masala topilmadi: <code>${esc(id)}</code>\n\nRo‘yxat: /export`);
    return;
  }
  const json = JSON.stringify(puzzle, null, 2);
  const escaped = json.replace(/[\\`]/g, '\\$&');
  const block = '```json\n' + escaped + '\n```';
  if (block.length <= 4000) {
    const sent = await tgCall('sendMessage', {
      chat_id: chatId,
      text: block,
      parse_mode: 'MarkdownV2',
      disable_web_page_preview: true,
    });
    if (sent.ok) return;
  }
  const doc = await sendJsonDocument(chatId, puzzle.id, json);
  if (!doc.ok) {
    await reply(chatId, `⚠️ JSON yuborilmadi: <code>${esc(puzzle.id)}</code>`);
  }
}

async function onExportCallback(query) {
  const chatId = query.message?.chat?.id ?? query.from?.id;
  if (!isAdminUser(query.from)) {
    await answerCallback(query.id, '⛔ Ruxsat yo‘q.', true);
    return;
  }
  const data = String(query.data ?? '');
  if (data.startsWith('xp:p:')) {
    const panel = buildExportPanel(Number(data.slice(5)));
    await answerCallback(query.id, '');
    if (query.message?.message_id) {
      const edited = await tgCall('editMessageText', {
        chat_id: chatId,
        message_id: query.message.message_id,
        text: panel.text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: panel.reply_markup,
      });
      if (edited.ok) return;
    }
    await reply(chatId, panel.text, { reply_markup: panel.reply_markup });
    return;
  }
  if (data.startsWith('xp:e:')) {
    await answerCallback(query.id, '📥 JSON tayyorlanmoqda…');
    await sendPuzzleExport(chatId, data.slice(5));
    return;
  }
  await answerCallback(query.id, 'Noma’lum tugma.');
}

/* --- Admin: tuzoqli debyutlar (Opening Traps) JSON eksporti -------------- */

const TRAP_PAGE_SIZE = 6;

function buildTrapPanel(pageIndex = 0) {
  const traps = allTraps();
  const total = traps.length;
  const totalPages = Math.max(1, Math.ceil(total / TRAP_PAGE_SIZE));
  const page = Math.min(Math.max(0, Number(pageIndex) || 0), totalPages - 1);
  const slice = traps.slice(page * TRAP_PAGE_SIZE, (page + 1) * TRAP_PAGE_SIZE);
  const lines = [
    '🪤 <b>Tuzoqli debyutlar (Opening Traps)</b>',
    '',
    `Jami: <b>${total}</b> ta tuzoq · Sahifa <b>${page + 1}/${totalPages}</b>`,
    'Har bir JSON ichida tayyor <code>ttsScript</code> va <code>voiceText</code> bor.',
    '',
  ];
  const keyboard = [];
  slice.forEach((trap, i) => {
    const side = trap.winnerSide === 'WHITE' ? 'Oq' : 'Qora';
    lines.push(
      `${page * TRAP_PAGE_SIZE + i + 1}. <code>${esc(trap.id)}</code> — ${esc(trap.name)} · ${side} yutadi · ${trap.line.length} yurish`,
    );
    keyboard.push([{ text: `📥 JSON olish · ${trap.id}`, callback_data: `xt:e:${trap.id}` }]);
  });
  const nav = [];
  if (page > 0) nav.push({ text: '⬅️ Oldingi', callback_data: `xt:p:${page - 1}` });
  if (page < totalPages - 1) nav.push({ text: 'Keyingi ➡️', callback_data: `xt:p:${page + 1}` });
  if (nav.length) keyboard.push(nav);
  return { text: lines.join('\n'), reply_markup: { inline_keyboard: keyboard } };
}

async function sendTrapDocument(chatId, id, json) {
  const token = process.env.TELEGRAM_BOT_TOKEN || '';
  if (!token) return { ok: false, error: 'no-token' };
  try {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('caption', `🪤 ${id} — tuzoqli debyut JSON`);
    form.append('document', new Blob([json], { type: 'application/json' }), `${id}.json`);
    const res = await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: 'POST',
      body: form,
    });
    const data = await res.json().catch(() => null);
    return { ok: Boolean(data?.ok), data };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

async function sendTrapExport(chatId, rawId) {
  const id = String(rawId ?? '').trim().split(/\s+/)[0] ?? '';
  if (!id) {
    const panel = buildTrapPanel(0);
    await reply(chatId, panel.text, { reply_markup: panel.reply_markup });
    return;
  }
  const trap = exportTrapJson(id);
  if (!trap) {
    await reply(chatId, `❌ Tuzoq topilmadi: <code>${esc(id)}</code>\n\nRo‘yxat: /start → «🪤 Tuzoqli debyutlar (JSON)»`);
    return;
  }
  const json = JSON.stringify(trap, null, 2);
  const escaped = json.replace(/[\\`]/g, '\\$&');
  const block = '```json\n' + escaped + '\n```';
  if (block.length <= 4000) {
    const sent = await tgCall('sendMessage', {
      chat_id: chatId,
      text: block,
      parse_mode: 'MarkdownV2',
      disable_web_page_preview: true,
    });
    if (sent.ok) return;
  }
  const doc = await sendTrapDocument(chatId, trap.id, json);
  if (!doc.ok) {
    await reply(chatId, `⚠️ JSON yuborilmadi: <code>${esc(trap.id)}</code>`);
  }
}

async function onTrapCallback(query) {
  const chatId = query.message?.chat?.id ?? query.from?.id;
  // Faqat adminlar: boshqa foydalanuvchilar tugmani ko‘rmaydi va javob olmaydi.
  if (!isAdminUser(query.from)) {
    await answerCallback(query.id, '⛔ Ruxsat yo‘q.', true);
    return;
  }
  const data = String(query.data ?? '');
  if (data.startsWith('xt:p:')) {
    const panel = buildTrapPanel(Number(data.slice(5)));
    await answerCallback(query.id, '');
    if (query.message?.message_id) {
      const edited = await tgCall('editMessageText', {
        chat_id: chatId,
        message_id: query.message.message_id,
        text: panel.text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: panel.reply_markup,
      });
      if (edited.ok) return;
    }
    await reply(chatId, panel.text, { reply_markup: panel.reply_markup });
    return;
  }
  if (data.startsWith('xt:e:')) {
    await answerCallback(query.id, '📥 JSON tayyorlanmoqda…');
    await sendTrapExport(chatId, data.slice(5));
    return;
  }
  await answerCallback(query.id, 'Noma’lum tugma.');
}

/* --- Callback tugmalari --------------------------------------------------- */

async function onChallengeAccept(query) {
  const roomId = String(query.data ?? '').split(':')[2] ?? '';
  const chatId = query.message?.chat?.id;
  const from = query.from ?? {};
  const name = fullName(from);

  const result = await acceptChallengeRoom({ roomId, userId: from.id, name });
  if (!result.ok) {
    await answerCallback(query.id, result.message ?? 'Jang qabul qilinmadi.', true);
    return;
  }

  await answerCallback(query.id, 'Jang qabul qilindi!');
  if (query.message?.message_id) {
    await tgCall('editMessageReplyMarkup', {
      chat_id: chatId,
      message_id: query.message.message_id,
      reply_markup: { inline_keyboard: [] },
    });
  }

  const link = await startAppUrl(roomId);
  const white = result.room?.white ?? 'Oq';
  const black = result.room?.black ?? 'Qora';
  const sent = await reply(
    chatId,
    `⚔️ <b>${esc(white)}</b> vs <b>${esc(black)}</b>\nJang boshlandi! Ikkalangiz pastdagi tugma bilan Mini App’ga kiring.`,
    { reply_markup: { inline_keyboard: [[{ text: '🎮 O‘yinga kirish', url: link }]] } },
  );
  if (!sent.ok) {
    // Havola yuborilmasa, hech bo'lmasa matn bilan yuboramiz.
    await reply(chatId, `O‘yin havolasi: ${link}`);
  }
}

async function onPuzzleAnswer(query) {
  const raw = String(query.data ?? '');
  const rest = raw.slice(3); // "pz:" dan keyin
  const cut = rest.lastIndexOf(':');
  const key = cut > 0 ? rest.slice(0, cut) : rest;
  const choice = cut > 0 ? rest.slice(cut + 1) : '';
  const puzzleId = key.slice(key.lastIndexOf(':') + 1);
  const puzzle = puzzleById(puzzleId);
  const chatId = query.message?.chat?.id;

  if (!puzzle) {
    await answerCallback(query.id, 'Masala topilmadi.', true);
    return;
  }

  const option = puzzle.options.find((o) => o.key === choice);
  const correct = Boolean(option?.ok);
  const recorded = await recordPuzzleAnswer({
    key,
    chatId,
    userId: query.from.id,
    choice,
    correct,
  });

  if (recorded.already) {
    await answerCallback(query.id, 'Siz bu masalaga allaqachon javob bergansiz.', true);
    return;
  }

  if (!correct) {
    await answerCallback(query.id, `❌ Noto‘g‘ri. Yechim: ${puzzleAnswer(puzzle)}`, true);
    return;
  }

  // Guruhga e'lon qilmaymiz: faqat mini app hisobiga tanga qo'shamiz.
  await creditCoins(`tg:${query.from.id}`, PUZZLE_REWARD_COINS);
  await answerCallback(query.id, `✅ To‘g‘ri! +${PUZZLE_REWARD_COINS} tanga mini app hisobingizda.`);
}

/**
 * Quiz so'rovnomasi javobi: to'g'ri javob uchun mini app hisobiga 10 tanga.
 * Guruhga hech qanday xabar yuborilmaydi.
 * Telegram `poll_answer` hodisasini faqat anonim bo'lmagan so'rovnoma uchun
 * yuboradi — shuning uchun poll `is_anonymous: false` bilan tashlanadi.
 */
async function onPollAnswer(answer) {
  const pollId = String(answer?.poll_id ?? '');
  const from = answer?.user ?? {};
  if (!pollId || !from.id) return;
  const asked = await puzzlePollById(pollId);
  if (!asked) return;
  // Javob bekor qilinsa, option_ids bo'sh keladi.
  const choices = Array.isArray(answer.option_ids) ? answer.option_ids.map(Number) : [];
  if (!choices.length) return;
  const puzzle = puzzleById(asked.puzzleId);
  if (!puzzle) return;

  await saveUser(from);
  const correct = choices.includes(Number(asked.correct));
  const recorded = await recordPuzzleAnswer({
    key: asked.key,
    chatId: asked.chatId,
    userId: from.id,
    choice: String(choices[0]),
    correct,
  });
  if (recorded.already || !correct) return;

  // Guruhga e'lon qilmaymiz: to'g'ri javob uchun mini app hisobiga tanga.
  await creditCoins(`tg:${from.id}`, PUZZLE_REWARD_COINS);
}

/* --- Asosiy handler ------------------------------------------------------- */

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

  // Bot ishga tushganda buyruqlar menyusi bir marta yoziladi.
  await Promise.race([
    ensureBotCommands().catch(() => false),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);

  // Guruhga qo'shilish/chiqish.
  const membership = update.my_chat_member || update.chat_member;
  const memberChat = membership?.chat;
  if (memberChat && (memberChat.type === 'group' || memberChat.type === 'supergroup')) {
    const status = membership.new_chat_member?.status;
    if (status === 'left' || status === 'kicked') await deactivateGroup(memberChat.id);
    else await saveGroup(memberChat);
  }

  // Quiz so'rovnomasiga javob (Тelegram faqat anonim bo'lmagan poll uchun yuboradi).
  if (update.poll_answer) {
    await onPollAnswer(update.poll_answer);
    res.status(200).json({ ok: true });
    return;
  }

  // Guruhdagi istalgan xabar: guruh va a'zoni saqlaymiz.
  const message = update.message || update.edited_message;
  const chat = message?.chat;
  let firstSeen = false;
  if (chat && (chat.type === 'group' || chat.type === 'supergroup')) {
    await saveGroup(chat);
    // Cron ishlamay qolsa, kunlik masala guruhdagi birinchi xabarda yuboriladi.
    try {
      await ensureDailyPuzzle(chat.id);
    } catch {
      /* masala yuborilmasa ham xabar qayta ishlanadi */
    }
    if (message.from && !message.from.is_bot) {
      await saveUser(message.from);
      await saveGroupPlayer(chat.id, message.from);
    }
  } else if (chat?.type === 'private' && message.from && !message.from.is_bot) {
    // Saqlashdan OLDIN: bu telegram_id bazada bormi?
    firstSeen = !(await userExists(message.from.id));
    await saveUser(message.from);
    // Botni shaxsiy chatda ishga tushirgan foydalanuvchi kunlik eslatma oladi.
    await registerReminderUser(message.from.id);
  }

  // Tugmalar.
  const query = update.callback_query;
  if (query?.data) {
    if (query.data.startsWith('ch:acc:')) await onChallengeAccept(query);
    else if (query.data.startsWith('pz:')) await onPuzzleAnswer(query);
    else if (query.data.startsWith('xp:')) await onExportCallback(query);
    else if (query.data.startsWith('xt:')) await onTrapCallback(query);
    else await answerCallback(query.id, 'Noma’lum tugma.');
    res.status(200).json({ ok: true });
    return;
  }

  const text = typeof message?.text === 'string' ? message.text : '';
  const chatId = chat?.id;
  const parsed = parseBotCommand(text);
  if (chatId && parsed.isCommand) {
    if (parsed.name === 'play') {
      await cmdPlay(message);
    } else if (parsed.name === 'turnir') {
      await cmdTournament(message);
    } else if (parsed.name === 'top') {
      await cmdTop(message);
    } else if (parsed.name === 'stat') {
      await cmdStat(message);
    } else if (parsed.name === 'help') {
      await cmdHelp(message);
    } else if (parsed.name === 'start') {
      await cmdStart(message, firstSeen);
    } else if (parsed.name === 'export' || parsed.name === 'export_puzzle') {
      // Faqat adminlar uchun; boshqa foydalanuvchilarga hech qanday javob yo'q.
      if (isAdminUser(message.from)) {
        if (parsed.name === 'export' && isGroupChat(chat)) {
          await reply(chatId, '📥 JSON olish uchun: <code>/export_puzzle &lt;id&gt;</code>');
        } else {
          if (!isGroupChat(chat)) ensureAdminCommands(chatId).catch(() => false);
          const arg = parsed.name === 'export_puzzle' ? (text.trim().split(/\s+/)[1] ?? '') : '';
          if (parsed.name === 'export_puzzle' && arg) {
            await sendPuzzleExport(chatId, arg);
          } else if (parsed.name === 'export' || !isGroupChat(chat)) {
            const panel = buildExportPanel(0);
            await reply(chatId, panel.text, { reply_markup: panel.reply_markup });
          } else {
            await reply(chatId, '📥 JSON olish uchun: <code>/export_puzzle &lt;id&gt;</code>');
          }
        }
      }
    }
    // Noma’lum `/...` yozuvlarga bot javob bermaydi (jim turadi).
  }

  // Telegram qayta yubormasligi uchun har doim 200.
  res.status(200).json({ ok: true });
}

/** Mini App ichida foydalanuvchini aniqlash uchun. */
export { verifyInitData };
