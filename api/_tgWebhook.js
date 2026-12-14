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
 * har kuni 11:00 (Toshkent) avtomatik yuboriladi — qo'lda buyruq yo'q.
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
  saveChallenge,
  saveGroup,
  saveGroupPlayer,
  saveUser,
  startAppUrl,
  titleOf,
  userNames,
} from './_botdata.js';
import { acceptChallengeRoom, addElo, createChallengeRoom, globalTop, playerStats, ratingsFor } from './_pvp.js';
import { bindReferrer, userExists } from './_referral.js';
import { currentTournament, maintain, tournamentView } from './_tournament.js';
import { ensureBotCommands, tgBotUsername, tgCall, verifyInitData } from './_tg.js';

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
  '/help — qo‘llanma',
].join('\n');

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
  const keyboard = await miniAppKeyboard(isGroupChat(message.chat));
  const from = message.from ?? {};
  const ref = startReferralId(message.text);
  let note = '';
  if (ref && from.id && !from.is_bot) {
    if (!firstSeen) {
      note = '\n\nℹ️ Siz botdan avval foydalanganingiz uchun referal bonusi faollashtirilmadi.';
    } else if (String(from.id) !== ref && (await bindReferrer(from.id, ref))) {
      note = '\n\n🎁 Referal qabul qilindi. Birinchi partiyani tugatgach +50 tanga olasiz.';
    }
  }
  await reply(message.chat.id, START_TEXT + note, keyboard ? { reply_markup: keyboard } : {});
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
    await answerCallback(query.id, `❌ Noto‘g‘ri. To‘g‘ri 1-yurish: ${puzzleAnswer(puzzle)}`, true);
    return;
  }

  if (recorded.rank >= 1 && recorded.rank <= 3) {
    await addElo(query.from.id, 10);
    await answerCallback(query.id, '✅ To‘g‘ri! +10 ELO');
    const place = MEDALS[recorded.rank - 1] ?? `${recorded.rank}.`;
    await reply(
      chatId,
      `🎉 <b>${esc(fullName(query.from))}</b> masalani yechdi! ${place} ${recorded.rank}-o‘rin · +10 ELO\nTo‘g‘ri 1-yurish: <code>${esc(puzzleAnswer(puzzle))}</code>`,
    );
    return;
  }

  await answerCallback(query.id, '✅ To‘g‘ri! Lekin birinchi 3 kishi allaqachon topgan.');
  await reply(
    chatId,
    `✅ <b>${esc(fullName(query.from))}</b> ham to‘g‘ri javob topdi: <code>${esc(puzzleAnswer(puzzle))}</code>`,
  );
}

/**
 * Quiz so'rovnomasi javobi: to'g'ri javobni birinchi topgan 3 kishiga +10 ELO.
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

  if (recorded.rank >= 1 && recorded.rank <= 3) {
    await addElo(from.id, 10);
    if (!asked.chatId) return;
    const place = MEDALS[recorded.rank - 1] ?? `${recorded.rank}.`;
    await reply(
      asked.chatId,
      `🎉 <b>${esc(fullName(from))}</b> masalani yechdi! ${place} ${recorded.rank}-o‘rin · +10 ELO\nTo‘g‘ri 1-yurish: <code>${esc(puzzleAnswer(puzzle))}</code>`,
    );
    return;
  }

  if (!asked.chatId) return;
  await reply(
    asked.chatId,
    `✅ <b>${esc(fullName(from))}</b> ham to‘g‘ri javob topdi: <code>${esc(puzzleAnswer(puzzle))}</code>`,
  );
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
  }

  // Tugmalar.
  const query = update.callback_query;
  if (query?.data) {
    if (query.data.startsWith('ch:acc:')) await onChallengeAccept(query);
    else if (query.data.startsWith('pz:')) await onPuzzleAnswer(query);
    else await answerCallback(query.id, 'Noma’lum tugma.');
    res.status(200).json({ ok: true });
    return;
  }

  const text = typeof message?.text === 'string' ? message.text : '';
  const chatId = chat?.id;
  if (chatId && text) {
    const command = text.trim().split(/\s+/)[0].replace(/@.*$/, '').toLowerCase();
    const url = webappUrl();
    if (command === '/play') {
      await cmdPlay(message);
    } else if (command === '/turnir' || command === '/tournament') {
      await cmdTournament(message);
    } else if (command === '/top') {
      await cmdTop(message);
    } else if (command === '/stat' || command === '/stats') {
      await cmdStat(message);
    } else if (command === '/help') {
      await cmdHelp(message);
    } else if (command === '/start' || command.startsWith('/')) {
      // Guruhda ham, shaxsiy chatda ham /start qo‘llanmani beradi.
      await cmdStart(message, firstSeen);
    } else if (!url) {
      await reply(chatId, '⚙️ Ilova manzili sozlanmagan (TELEGRAM_WEBAPP_URL).');
    }
  }

  // Telegram qayta yubormasligi uchun har doim 200.
  res.status(200).json({ ok: true });
}

/** Mini App ichida foydalanuvchini aniqlash uchun. */
export { verifyInitData };
