/**
 * Oylik turnir medallari (Oltin 🥇 / Kumush 🥈 / Bronza 🥉).
 *
 * Medallar `player_badges` jadvalida saqlanadi, matni:
 *   "Dekabr 2026 🥇", "Dekabr 2026 🥈", "Dekabr 2026 🥉".
 * Reyting va PvP da o'yinchi niki yonida eng yuqori medali ko'rsatiladi:
 * oltin > kumush > bronza; teng bo'lsa — eng yangi oy.
 */
import { sql, storeReady } from './_store.js';

const MEDAL_RANK = { '🥇': 3, '🥈': 2, '🥉': 1 };

/** Badge matnidan medal emojisini ajratadi (bo'lmasa `null`). */
export function medalEmoji(badge) {
  const text = String(badge ?? '');
  if (text.includes('🥇')) return '🥇';
  if (text.includes('🥈')) return '🥈';
  if (text.includes('🥉')) return '🥉';
  return null;
}

/** Ro'yxatdagi eng yuqori medal. */
export function bestMedal(rows) {
  let best = null;
  for (const row of rows ?? []) {
    const medal = medalEmoji(row.badge);
    if (!medal) continue;
    const rank = MEDAL_RANK[medal];
    if (
      !best ||
      rank > best.rank ||
      (rank === best.rank && String(row.awardedAt ?? '') > String(best.awardedAt ?? ''))
    ) {
      best = { rank, badge: String(row.badge), medal, place: row.place ?? null, awardedAt: row.awardedAt ?? null };
    }
  }
  if (!best) return null;
  return { badge: best.badge, medal: best.medal, place: best.place, awardedAt: best.awardedAt };
}

/** Bir nechta pid uchun eng yuqori medal: `Map<pid, { badge, medal, place, awardedAt }>`. */
export async function medalsForPids(pids) {
  const list = [...new Set((pids ?? []).map((p) => String(p ?? '')).filter(Boolean))].slice(0, 300);
  const out = new Map();
  if (!list.length || !storeReady()) return out;
  const marks = list.map(() => '?').join(', ');
  const res = await sql(`SELECT pid, badge, place, awarded_at FROM player_badges WHERE pid IN (${marks})`, list);
  if (!res.ok) return out;
  const grouped = new Map();
  for (const [pid, badge, place, at] of res.rows) {
    const key = String(pid);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push({ badge: badge ?? '', place: Number(place) || null, awardedAt: at ?? null });
  }
  for (const [pid, rows] of grouped) {
    const best = bestMedal(rows);
    if (best) out.set(pid, best);
  }
  return out;
}

/** Bitta pid uchun eng yuqori medal. */
export async function medalForPid(pid) {
  const map = await medalsForPids([pid]);
  return map.get(String(pid ?? '')) ?? null;
}
