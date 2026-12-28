/**
 * Tez o'yin (raqib qidirish) e'loni: barcha faol guruhlarga yuboriladi.
 *
 *  - Qidiruv boshlanganda: «RAQIB QIDIRILMOQDA» + o'yinchi, reyting, vaqt.
 *  - Raqib topilganda: xabar «✅ Raqib topildi — o'yin boshlandi» ga tahrirlanadi.
 *  - Qidiruv bekor qilinganda: xabar «❌ Qidiruv bekor qilindi» ga tahrirlanadi.
 */
import { activeGroups, botStartApp, clearSeekAds, esc, saveSeekAd, seekAdsOf } from './_botdata.js';
import { tgCall } from './_tg.js';

const CHUNK = 8;

/** Vaqt va rejim matni: `5+3` yoki `5+3 · 🎲 Jerebyovka`. */
function timeLabel(room) {
  const inc = Math.round(Number(room.inc_ms ?? 0) / 1000);
  const label = `${Number(room.minutes) || 5}+${inc}`;
  return room.variant === 'idf' ? `${label} · 🎲 Jerebyovka (IDF PRO)` : label;
}

/** Qidiruv e'loni matni. */
export function seekText(room) {
  return [
    '🧠 <b>RAQIB QIDIRILMOQDA</b>',
    '',
    `👤 <b>${esc(room.white_name ?? 'O‘yinchi')}</b>`,
    `⭐ Reyting: <b>${Number(room.white_elo) || 1000}</b>`,
    `⏱ ${timeLabel(room)}`,
    '',
    '♟ <b>Checkers Go</b> — tez o‘yin. Raqib bo‘lish uchun tugmani bosing.',
  ].join('\n');
}

/** Raqib topilgandagi matn. */
export function foundText(room) {
  const white = esc(room.white_name ?? 'Oq');
  const black = esc(room.black_name ?? 'Qora');
  const whiteElo = Number(room.white_elo) || 1000;
  const blackElo = Number(room.black_elo) || 1000;
  return [
    '✅ <b>Raqib topildi — o‘yin boshlandi!</b>',
    '',
    `⚔️ <b>${white}</b> (${whiteElo}) — <b>${black}</b> (${blackElo})`,
    `⏱ ${timeLabel(room)}`,
  ].join('\n');
}

/** Qidiruv bekor qilingandagi matn. */
export function cancelText(room) {
  return [
    '❌ <b>Qidiruv bekor qilindi</b>',
    '',
    `👤 ${esc(room.white_name ?? 'O‘yinchi')} raqib qidiruvini to‘xtatdi.`,
  ].join('\n');
}

/** Qidiruv boshlanganda barcha guruhlarga e'lon yuboradi. */
export async function announceQuickSearch(room) {
  const groups = await activeGroups();
  if (!groups.length) return 0;
  let url = '';
  try {
    url = await botStartApp(`room_${room.id}`);
  } catch {
    url = '';
  }
  const replyMarkup = url
    ? { inline_keyboard: [[{ text: '🎮 Raqib bo‘lish', url }]] }
    : undefined;
  const text = seekText(room);
  let sent = 0;
  for (let i = 0; i < groups.length; i += CHUNK) {
    await Promise.all(
      groups.slice(i, i + CHUNK).map(async (group) => {
        const res = await tgCall('sendMessage', {
          chat_id: group.chatId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
        const messageId = res.ok ? res.data?.result?.message_id : null;
        if (messageId) {
          sent += 1;
          await saveSeekAd(room.id, group.chatId, messageId);
        }
      }),
    );
  }
  return sent;
}

/** E'lonlarni yakuniy matnga tahrirlaydi va yozuvlarni tozalaydi. */
export async function editQuickAds(room, text) {
  const ads = await seekAdsOf(room.id);
  if (!ads.length) return 0;
  let edited = 0;
  for (let i = 0; i < ads.length; i += CHUNK) {
    await Promise.all(
      ads.slice(i, i + CHUNK).map(async ({ chatId, messageId }) => {
        const res = await tgCall('editMessageText', {
          chat_id: chatId,
          message_id: messageId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: { inline_keyboard: [] },
        });
        if (res.ok) edited += 1;
      }),
    );
  }
  await clearSeekAds(room.id);
  return edited;
}

/** Raqib topildi: e'lonni yangilaydi. */
export async function completeQuickSearchAd(room) {
  return editQuickAds(room, foundText(room));
}

/** Qidiruv bekor qilindi: e'lonni yangilaydi. */
export async function cancelQuickSearchAd(room) {
  return editQuickAds(room, cancelText(room));
}
