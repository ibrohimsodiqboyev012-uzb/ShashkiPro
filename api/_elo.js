/**
 * ELO reytingi va PVP uchun raqib tanlash.
 *
 * Har bir hisob START_ELO (1000) bilan boshlanadi. Raqib faqat reytingi
 * yaqin (±MATCH_WINDOW) xonadan olinadi — shuning uchun yangi o'yinchi
 * tasodifan ancha kuchli raqibga tushmaydi.
 */

/** Yangi hisobning boshlang'ich reytingi. */
export const START_ELO = 1000;
/** Bitta partiya reytingni qanchalik o'zgartiradi. */
export const ELO_K = 32;
/** Raqib reytingi shu chegaradan yaqin bo'lsa topiladi (±ELO). */
export const MATCH_WINDOW = 200;
/** Kutayotgan xona shu vaqtdan keyin hisobga olinmaydi. */
export const WAIT_TTL = 30 * 60 * 1000;

/** Kutilgan natija: 1 — to'liq ustunlik, 0.5 — teng. */
export function expectedScore(mine, theirs) {
  const a = Number.isFinite(Number(mine)) ? Number(mine) : START_ELO;
  const b = Number.isFinite(Number(theirs)) ? Number(theirs) : START_ELO;
  return 1 / (1 + Math.pow(10, (b - a) / 400));
}

/** Yangi reyting. `score`: 1 — g'alaba, 0.5 — durang, 0 — mag'lubiyat. */
export function nextElo(mine, theirs, score) {
  const base = Number.isFinite(Number(mine)) ? Number(mine) : START_ELO;
  return Math.round(base + ELO_K * (score - expectedScore(base, theirs)));
}

/** Reyting yozuvi uchun natija nomi. */
export const outcomeOf = (score) => (score >= 1 ? 'win' : score <= 0 ? 'loss' : 'draw');

/**
 * Kutayotgan xonalar ichidan reytingi eng yaqin raqibni tanlaydi.
 * Mos xona bo'lmasa `null` qaytadi (yangi xona ochiladi).
 */
export function pickWaiting(rooms, myElo, myPid, minutes, incMs, now = Date.now(), variant = 'standard') {
  const elo = Number.isFinite(Number(myElo)) ? Number(myElo) : START_ELO;
  let best = null;
  let bestDiff = Infinity;
  for (const room of rooms ?? []) {
    if (!room || room.status !== 'waiting' || room.black || !room.white) continue;
    if (room.white === myPid) continue;
    if (Number(room.is_private ?? 0) !== 0) continue;
    if (String(room.variant ?? 'standard') !== String(variant ?? 'standard')) continue;
    if (Number(room.minutes) !== Number(minutes)) continue;
    if (Number(room.inc_ms ?? 0) !== Number(incMs ?? 0)) continue;
    const created = Date.parse(room.created_at ?? '');
    if (Number.isFinite(created) && now - created > WAIT_TTL) continue;
    const diff = Math.abs((Number(room.white_elo) || START_ELO) - elo);
    if (diff > MATCH_WINDOW) continue;
    if (diff < bestDiff) {
      best = room;
      bestDiff = diff;
    }
  }
  return best;
}
