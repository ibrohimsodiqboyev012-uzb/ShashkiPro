/**
 * GET /api/tg/cron — har kuni 09:00 (Toshkent, UTC+5) kunlik masala.
 *
 * Vercel cron vaqtni faqat UTC bilan yozadi, shuning uchun `vercel.json` da
 * `0 4 * * *` turadi (04:00 UTC = 09:00 Asia/Tashkent). Zaxira: `0 5 * * *`.
 * 19:00 (Toshkent) da botga /start bosgan foydalanuvchilarga kunlik o‘yin
 * eslatmasi yuboriladi: `0 14 * * *` (14:00 UTC = 19:00), zaxira `0 15 * * *`.
 *
 * Har bir faol guruhga bitta masala yuboriladi. Takroriy yuborishdan
 * `tg_daily` jadvali saqlaydi: kalit (chat_id, YYYY-MM-DD) — server qayta
 * ishga tushsa ham o'sha kuni dublikat ketmaydi. Bot guruhdan chiqarilgan
 * bo'lsa, guruh `tg_groups.active = 0` bilan ro'yxatdan olinadi (keyingi
 * kunlarda urinilmaydi) va qolgan guruhlarga yuborish davom etadi.
 *
 * Xavfsizlik: `CRON_SECRET` qo'yilgan bo'lsa, `Authorization: Bearer <secret>`
 * talab qilinadi (Vercel cron shu sarlavhani o'zi yuboradi).
 */
import {
  activeGroups,
  DAILY_SEND_MINUTE,
  dailyPuzzle,
  dailySent,
  deactivateGroup,
  markDailySent,
  sendPuzzle,
  TASHKENT_OFFSET_MS,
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
  // 09:00 (Toshkent) dan oldin yubormaymiz, keyingi cron yoki xabar yuboradi.
  const local = new Date(Date.now() + TASHKENT_OFFSET_MS);
  const localMinute = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (localMinute < DAILY_SEND_MINUTE) {
    return res
      .status(200)
      .json({ ok: true, day, early: true, groups: 0, sent: 0, skipped: 0, failed: 0, reminded: 0, reminderFailed: 0 });
  }
  const groups = await activeGroups();
  const errors = [];
  const removed = [];
  let sent = 0;
  let skipped = 0;

  for (const group of groups) {
    try {
      // Bugun bu guruhga yuborilganmi (dublikat himoyasi).
      if (await dailySent(group.chatId, day)) {
        skipped += 1;
        continue;
      }
      const result = await sendPuzzle(group.chatId);
      if (result.ok) {
        sent += 1;
        await markDailySent(group.chatId, day, result.puzzle.id, result.messageId);
        continue;
      }
      // Bot guruhdan chiqarilgan: ro'yxatdan o'chiramiz, davom etamiz.
      if (groupGone(result.error)) {
        await deactivateGroup(group.chatId);
        removed.push(group.chatId);
        continue;
      }
      errors.push({ chatId: group.chatId, error: String(result.error ?? 'send-failed') });
    } catch (err) {
      errors.push({ chatId: group.chatId, error: String(err) });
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
    groups: groups.length,
    sent,
    skipped,
    removed: removed.length,
    failed: errors.length,
    errors: errors.slice(0, 10),
    reminded: reminder.reminded ?? 0,
    reminderFailed: reminder.failed ?? 0,
  });
}
