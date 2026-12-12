/**
 * Viloyat/hudud ro'yxati (Mini App va bot uchun bir xil).
 *
 * Foydalanuvchi tanlagan hudud `pvp_ratings.region` da saqlanadi.
 */
export const REGIONS = [
  'Toshkent sh.',
  'Toshkent vil.',
  'Samarqand',
  'Andijon',
  'Farg‘ona',
  'Namangan',
  'Buxoro',
  'Xorazm',
  'Qashqadaryo',
  'Surxondaryo',
  'Jizzax',
  'Sirdaryo',
  'Navoiy',
  'Qoraqalpog‘iston',
];

/** Taqqoslash uchun sodda ko'rinish: apostrof va qo'shimchalar olib tashlanadi. */
function keyOf(raw) {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[‘’'`ʻʼ]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*(shahri|sh|viloyati|vil)\.?$/i, '')
    .trim();
}

/** Kiritilgan hududni standart nomga keltiradi. Noma'lum bo'lsa `null`. */
export function normalizeRegion(raw) {
  const key = keyOf(raw);
  if (!key) return null;
  const found = REGIONS.find((region) => keyOf(region) === key);
  if (found) return found;
  if (key === 'toshkent' || key === 'tashkent') return 'Toshkent sh.';
  if (key === 'qoraqalpogiston' || key === 'qoraqalpoqiston' || key === 'nukus') return 'Qoraqalpog‘iston';
  return null;
}

/** ELO dan viloyat uchun "yig'ilgan ochko" (har bir o'yinchi uchun). */
export const REGION_POINT_BASE = 1000;
