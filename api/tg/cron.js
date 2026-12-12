/**
 * GET /api/tg/cron — har kuni 20:00 (Toshkent, UTC+5) kunlik masala.
 *
 * `vercel.json` dagi `crons` yozuvi bu manzilni 15:00 UTC da chaqiradi.
 * Har bir faol guruhga bitta masala yuboriladi; takroriy yuborishdan
 * `tg_daily` jadvali saqlaydi.
 *
 * Xavfsizlik: `CRON_SECRET` qo'yilgan bo'lsa, `Authorization: Bearer <secret>`
 * talab qilinadi (Vercel cron shu sarlavhani o'zi yuboradi).
 */
import { activeGroups, dailyPuzzle, dailySent, markDailySent, sendPuzzle, tashkentDate } from '../_botdata.js';
import { maintain } from '../_tournament.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ ok: false, error: 'method' });
  }

  const secret = String(process.env.CRON_SECRET || '').trim();
  if (secret) {
    const header = String(req.headers['authorization'] || '');
    if (header !== `Bearer ${secret}`) return res.status(403).json({ ok: false, error: 'forbidden' });
  }

  // Turnirlar: haftalik jadval va tugaganlarni yopish (mukofot + e'lon).
  try {
    await maintain();
  } catch {
    /* turnir xatosi kunlik masalani to'xtatmaydi */
  }

  const day = tashkentDate();
  const groups = await activeGroups();
  let sent = 0;
  let skipped = 0;
  const errors = [];

  for (const group of groups) {
    if (await dailySent(group.chatId, day)) {
      skipped += 1;
      continue;
    }
    const result = await sendPuzzle(group.chatId);
    if (result.ok) {
      sent += 1;
      await markDailySent(group.chatId, day, result.puzzle.id, result.messageId);
    } else {
      errors.push(group.chatId);
    }
  }

  return res.status(200).json({
    ok: true,
    day,
    puzzle: dailyPuzzle(day).id,
    groups: groups.length,
    sent,
    skipped,
    failed: errors.length,
  });
}
