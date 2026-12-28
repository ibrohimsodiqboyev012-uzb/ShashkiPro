/**
 * GET /api/tg/cron — kunlik masala: 09:00, 13:00 va 18:00 (Toshkent, UTC+5).
 *
 * Vercel cron vaqtni faqat UTC bilan yozadi, shuning uchun `vercel.json` da:
 *   04:00 UTC = 09:00 (zaxira 05:00 UTC), 08:00 UTC = 13:00 (zaxira 09:00 UTC),
 *   13:00 UTC = 18:00 (zaxira 14:00 UTC).
 * 19:00 (Toshkent) da botga /start bosgan foydalanuvchilarga kunlik o‘yin
 * eslatmasi yuboriladi: `0 14 * * *` (14:00 UTC = 19:00), zaxira `0 15 * * *`.
 *
 * Har bir faol guruhga navbati kelgan har bir slot uchun bitta masala
 * yuboriladi. Takroriy yuborishdan `tg_daily` jadvali saqlaydi: kalit
 * (chat_id, sana#slot) — server qayta ishga tushsa ham o'sha vaqtda dublikat
 * ketmaydi. Bot guruhdan chiqarilgan bo'lsa, guruh `tg_groups.active = 0`
 * bilan ro'yxatdan olinadi va qolgan guruhlarga yuborish davom etadi.
 *
 * Xavfsizlik: `CRON_SECRET` qo'yilgan bo'lsa, `Authorization: Bearer <secret>`
 * talab qilinadi (Vercel cron shu sarlavhani o'zi yuboradi).
 */
import {
  activeGroups,
  dailyPuzzle,
  dailySent,
  dailySlotsDue,
  deactivateGroup,
  markDailySent,
  sendPuzzle,
  tashkentDate,
} from './_botdata.js';
import { sendReminders } from './_reminders.js';
import { maintain } from './_tournament.js';

/** Telegram xatolari: bot guruhda yo'q yoki guruh o'chirilgan. */
const GONE_ERRORS = [
  'chat not found',
  'bot was kicked',
  'bot is not a member',
  'bot was blocked',
  'user is deactivated',
  'group chat is deactivated',
  'peer_id_invalid',
  'group chat was upgraded',
];

/** Xato matni guruh yo'qligini bildiradimi. */
function groupGone(error) {
  const text = String(error ?? '').toLowerCase();
  return GONE_ERRORS.some((needle) => text.includes(needle));
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'method' });
  }

  const secret = String(process.env.CRON_SECRET || '').trim();
  if (secret) {
    const header = String(req.headers['authorization'] || '');
    const querySecret = String(req.query?.secret || '');
    if (header !== `Bearer ${secret}` && querySecret !== secret) {
      return res.status(403).json({ ok: false, error: 'forbidden' });
    }
  }

  // Turnirlar: haftalik jadval va tugaganlarni yopish (mukofot + e'lon).
  try {
    await maintain();
  } catch {
    /* turnir xatosi kunlik masalani to'xtatmaydi */
  }

  const day = tashkentDate();
  // Vercel Hobby cron soat ichida istalgan daqiqada ishga tushishi mumkin:
  // vaqti kelmagan slot yuborilmaydi, keyingi cron yoki xabar yuboradi.
  const dueSlots = dailySlotsDue();
  if (!dueSlots.length) {
    return res
      .status(200)
      .json({ ok: true, day, early: true, groups: 0, sent: 0, skipped: 0, failed: 0, reminded: 0, reminderFailed: 0 });
  }
  const groups = await activeGroups();
  const errors = [];
  const removed = new Set();
  let sent = 0;
  let skipped = 0;

  for (const group of groups) {
    for (const { slot } of dueSlots) {
      if (removed.has(String(group.chatId))) break;
      try {
        // Bu guruhga shu slot uchun yuborilganmi (dublikat himoyasi).
        if (await dailySent(group.chatId, day, slot)) {
          skipped += 1;
          continue;
        }
        const result = await sendPuzzle(group.chatId, { date: day, slot });
        if (result.ok) {
          sent += 1;
          await markDailySent(group.chatId, day, result.puzzle.id, result.messageId, slot);
          continue;
        }
        // Bot guruhdan chiqarilgan: ro'yxatdan o'chiramiz, davom etamiz.
        if (groupGone(result.error)) {
          await deactivateGroup(group.chatId);
          removed.add(String(group.chatId));
          break;
        }
        errors.push({ chatId: group.chatId, slot, error: String(result.error ?? 'send-failed') });
      } catch (err) {
        errors.push({ chatId: group.chatId, slot, error: String(err) });
      }
    }
  }

  // Botga /start bosgan foydalanuvchilarga kunlik eslatma (19:00 Toshkentdan keyin).
  let reminder = { ok: true, reminded: 0, failed: 0, errors: [] };
  try {
    reminder = await sendReminders({ day });
  } catch (err) {
    reminder = { ok: false, reminded: 0, failed: 1, errors: [String(err)] };
  }

  return res.status(200).json({
    ok: true,
    day,
    puzzle: dailyPuzzle(day).id,
    slots: dueSlots.map(({ slot }) => ({ slot, puzzle: dailyPuzzle(day, slot).id })),
    groups: groups.length,
    sent,
    skipped,
    removed: removed.size,
    failed: errors.length,
    errors: errors.slice(0, 10),
    reminded: reminder.reminded ?? 0,
    reminderFailed: reminder.failed ?? 0,
  });
}
