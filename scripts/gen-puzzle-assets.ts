#!/usr/bin/env bun
/**
 * Kunlik masala uchun bot aktivlarini yasaydi:
 *
 *   1) `public/puzzles/<id>.png` — haqiqiy 8x8 rus shashkasi taxtasi rasmi
 *      (chetlarida a–h va 1–8 koordinatalari, oq/qora donalar va damkalar);
 *   2) `api/_puzzles.js` — 60 ta tekshirilgan masala (FEN + to'g'ri yurish);
 *   3) `api/_puzzlepoll.js` — har masala uchun 4 variantli quiz ro'yxati
 *      (1 to'g'ri + 3 chalg'ituvchi, hammasi o'sha taxtadagi yurishlar).
 *
 * Manba: `public/data/puzzles-1..4.json` (tekshirilgan, yagona javobli masalalar).
 * Har nomzod dvigatel bilan tekshiriladi:
 *   • yurish oq tomonda;
 *   • urish bor va eng ko'p dona uriladi (rus shashkasining majburiy qoidasi);
 *   • eng ko'p urish YAGONA (aks holda savolning bitta javobi bo'lmaydi);
 *   • bazadagi yozilgan yurish shu yagona yurishga teng.
 *
 * Ishga tushirish: `bun scripts/gen-puzzle-assets.ts`
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { legalMoves, moveNotation, parseFen } from '../src/engine/rules';
import { search } from '../src/engine/ai';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'puzzles');
/** Nechta masala yasaladi (kuniga bittasi aylanadi). */
const COUNT = 60;

const C = {
  bg: '#140e09',
  frame: '#3a2819',
  frameEdge: '#221609',
  light: '#ecdcc0',
  dark: '#7d5b44',
  white: '#fffdf6',
  whiteMid: '#f0e3c8',
  whiteRim: '#8d7455',
  black: '#232a35',
  blackDeep: '#10141b',
  blackRim: '#0a0d12',
  gold: '#e8b65a',
  coord: '#e8d6bb',
};

const SIZE = 1080;
const CELL = 116;
const BOARD = CELL * 8;
const PAD = (SIZE - BOARD) / 2; // 76

/* --- Manba ---------------------------------------------------------------- */

/** @typedef {{ id?: string, fen: string, best?: string, theme?: string }} DbRow */

const files = [1, 2, 3, 4].map((n) => join(ROOT, 'public', 'data', `puzzles-${n}.json`));
const rows = files.flatMap((file) => JSON.parse(readFileSync(file, 'utf8')) as DbRow[]);

/* --- Tekshirish ----------------------------------------------------------- */

const FILE_NAMES = 'abcdefgh';
const sqName = (f: number, r: number) => `${FILE_NAMES[f]}${r + 1}`;
const boardAt = (board: Uint8Array, f: number, r: number) => board[r * 8 + f] ?? 0;
const onBoard = (f: number, r: number) => f >= 0 && f < 8 && r >= 0 && r < 8;

/**
 * Pozitsiyani tekshiradi va yagona to'g'ri yurishni qaytaradi.
 * @returns {{ move: ReturnType<typeof legalMoves>[number] } | { error: string }}
 */
function solve(row: DbRow) {
  let pos;
  try {
    pos = parseFen(row.fen);
  } catch {
    return { error: 'fen' };
  }
  if (pos.turn !== 1) return { error: 'turn' };
  const legal = legalMoves(pos);
  const captures = legal.filter((m) => m.caps.length > 0);
  if (!captures.length) return { error: 'quiet' };
  const max = Math.max(...captures.map((m) => m.caps.length));
  const best = captures.filter((m) => m.caps.length === max);
  if (best.length !== 1) return { error: 'ambiguous' };
  if (max < 2) return { error: 'single' };
  const move = best[0];
  /* Rus qoidasi: oddiy dona zanjir o'rtasida damka bo'lmaydi — faqat
to'xtagan katakda (oxirgi yurishda) damka bo'ladi. Shuning uchun
zanjir o'rtasida 8-qatorga tushadigan yurishlar olinmaydi. */
  if (pos.board[move.from] === 1) {
    for (let i = 1; i < move.path.length - 1; i += 1) {
      if (move.path[i] >> 3 === 7) return { error: 'crown-cross' };
    }
  }
  const note = moveNotation(move);
  const recorded = (row.best ?? '').trim();
  if (recorded && recorded !== note) return { error: 'mismatch' };
  if (pos.board.reduce((n, v) => n + (v ? 1 : 0), 0) > 20) return { error: 'crowded' };
  return { move };
}

/** Yurishning faqat birinchi qadami: `c3-d4` yoki `b8:d6`. */
function firstStep(move: ReturnType<typeof legalMoves>[number]): string {
  const sep = move.caps.length ? ':' : '-';
  const parts = moveNotation(move).split(sep);
  return `${parts[0]}${sep}${parts[1]}`;
}

/** Bitta donaning oddiy (urishsiz) yurishlari: 1 dona — oldinga, damka — diagonal bo'ylab. */
function quietOf(board: Uint8Array, f: number, r: number, king: boolean): string[] {
  const out: string[] = [];
  const dirs: number[][] = king
    ? [
        [-1, 1],
        [1, 1],
        [-1, -1],
        [1, -1],
      ]
    : [
        [-1, 1],
        [1, 1],
      ];
  for (const [df, dr] of dirs) {
    let nf = f + df;
    let nr = r + dr;
    while (onBoard(nf, nr)) {
      if (boardAt(board, nf, nr)) break;
      out.push(`${sqName(f, r)}-${sqName(nf, nr)}`);
      if (!king) break;
      nf += df;
      nr += dr;
    }
  }
  return out;
}

/**
 * Variantlar bir xil uzunlikda — bitta yurish. To'g'ri javob: eng kuchli
 * kombinatsiyani boshlab beradigan birinchi qadam. Qolganlari shu taxtadagi
 * boshqa oq donalarning real yurishlari (ko'pi bilan 2 tasi boshqa donadan,
 * 1 tasi uruvchi donadan — urish o'rniga oddiy yurish).
 */
function buildPoll(row: DbRow, pos: ReturnType<typeof parseFen>, move: ReturnType<typeof legalMoves>[number]) {
  const correct = firstStep(move);
  const other: string[] = [];
  const same: string[] = [];
  const push = (bucket: string[], step: string) => {
    if (step === correct || bucket.includes(step)) return;
    bucket.push(step);
  };
  // Urishlar: boshqa donalarning urishlari (eng ko'p bo'lmagan) va shu donaning davomi.
  for (const candidate of legalMoves(pos)) {
    push(candidate.from === move.from ? same : other, firstStep(candidate));
  }
  // Oddiy yurishlar: rus qoidasida urish majburiy, shuning uchun ular — tuzoq.
  for (let r = 0; r < 8; r += 1) {
    for (let f = 0; f < 8; f += 1) {
      const piece = boardAt(pos.board, f, r);
      if (piece !== 1 && piece !== 2) continue;
      const bucket = r * 8 + f === move.from ? same : other;
      for (const step of quietOf(pos.board, f, r, piece === 2)) push(bucket, step);
    }
  }
  const wrong: string[] = [];
  for (const step of [...other.slice(0, 2), ...same.slice(0, 1), ...other.slice(2), ...same.slice(1)]) {
    if (wrong.length >= 3) break;
    if (!wrong.includes(step)) wrong.push(step);
  }
  if (wrong.length < 3) return null;
  const options = [correct, ...wrong];
  // Barqaror "aralashtirish": id bo'yicha bir xil tartib.
  let seed = 0;
  const text = `${row.fen}${correct}`;
  for (const ch of text) seed = (seed * 31 + ch.charCodeAt(0)) % 2147483647;
  for (let i = options.length - 1; i > 0; i -= 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const j = seed % (i + 1);
    [options[i], options[j]] = [options[j], options[i]];
  }
  return { options, correct: options.indexOf(correct) };
}

/* --- Tanlash -------------------------------------------------------------- */

const rejected: Record<string, number> = {};
const seenFen = new Set<string>();
type Item = { fen: string; theme: string; move: ReturnType<typeof legalMoves>[number]; caps: number };
const candidates: Item[] = [];

for (const row of rows) {
  const fen = String(row.fen ?? '').trim();
  if (!fen || seenFen.has(fen)) continue;
  const solved = solve(row);
  if ('error' in solved) {
    rejected[solved.error] = (rejected[solved.error] ?? 0) + 1;
    continue;
  }
  seenFen.add(fen);
  candidates.push({
    fen,
    theme: String(row.theme ?? '').trim() || 'Kombinatsiya',
    move: solved.move,
    caps: solved.move.caps.length,
  });
}

/** Uzun zanjirlar kam bo'lgani uchun ularni alohida kvota bilan olamiz. */
const QUOTAS = [
  { min: 4, take: 18 },
  { min: 3, take: 24 },
  { min: 2, take: 18 },
];
const chosen: Item[] = [];
for (const { min, take } of QUOTAS) {
  const group = candidates.filter(
    (c) => c.caps === min || (min === 4 && c.caps > 4),
  );
  chosen.push(...group.slice(0, take));
}
chosen.sort((a, b) => b.caps - a.caps);
// Kvota to'lmasa (masalan, variant yetmasa), qolgan nomzodlar bilan to'ldiramiz.
const picked = new Set(chosen.map((c) => c.fen));
for (const candidate of candidates) {
  if (!picked.has(candidate.fen)) chosen.push(candidate);
}

/* --- Rasm ---------------------------------------------------------------- */

/** Bitta dona: oq, qora yoki damka (toj bilan). */
function disc(cx: number, cy: number, r: number, white: boolean, king: boolean): string {
  const body = white
    ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#gWhite)" stroke="${C.whiteRim}" stroke-width="${r * 0.11}"/>
       <circle cx="${cx}" cy="${cy}" r="${r * 0.76}" fill="none" stroke="rgba(141,116,85,.35)" stroke-width="${r * 0.07}"/>`
    : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#gBlack)" stroke="${C.blackRim}" stroke-width="${r * 0.11}"/>
       <circle cx="${cx}" cy="${cy}" r="${r * 0.76}" fill="none" stroke="${C.gold}" stroke-width="${r * 0.07}" opacity="0.7"/>`;
  if (!king) return `<g filter="url(#sh)">${body}</g>`;
  // Damka: oltin toj — kichik rasmda ham aniq ko'rinadi.
  const k = r * 0.62;
  const crown = [
    `M ${cx - k} ${cy + k * 0.42}`,
    `L ${cx - k} ${cy - k * 0.5}`,
    `L ${cx - k * 0.42} ${cy - k * 0.05}`,
    `L ${cx} ${cy - k * 0.72}`,
    `L ${cx + k * 0.42} ${cy - k * 0.05}`,
    `L ${cx + k} ${cy - k * 0.5}`,
    `L ${cx + k} ${cy + k * 0.42}`,
    'Z',
  ].join(' ');
  return `<g filter="url(#sh)">${body}
    <path d="${crown}" fill="${C.gold}" stroke="#8a6520" stroke-width="${r * 0.05}" stroke-linejoin="round"/>
  </g>`;
}

/** FEN dan rasm: oq tomon pastda, koordinatalar chetida. */
function boardSvg(fen: string): string {
  const pos = parseFen(fen);
  const squares: string[] = [];
  const pieces: string[] = [];

  for (let row = 0; row < 8; row += 1) {
    const rank = 7 - row; // yuqori qator — 8
    for (let file = 0; file < 8; file += 1) {
      const dark = (file + rank) % 2 === 0;
      squares.push(
        `<rect x="${file * CELL}" y="${row * CELL}" width="${CELL}" height="${CELL}" fill="${
          dark ? C.dark : C.light
        }"/>`,
      );
      const piece = pos.board[rank * 8 + file];
      if (!piece) continue;
      const white = piece === 1 || piece === 2;
      const king = piece === 2 || piece === 4;
      pieces.push(disc(file * CELL + CELL / 2, row * CELL + CELL / 2, CELL * 0.42, white, king));
    }
  }

  const coords: string[] = [];
  for (let file = 0; file < 8; file += 1) {
    coords.push(
      `<text x="${file * CELL + CELL / 2}" y="${BOARD + 42}" fill="${C.coord}" font-family="Arial, sans-serif" font-size="34" font-weight="700" text-anchor="middle">${FILE_NAMES[file]}</text>`,
    );
  }
  for (let rank = 1; rank <= 8; rank += 1) {
    const row = 8 - rank;
    coords.push(
      `<text x="-40" y="${row * CELL + CELL / 2 + 12}" fill="${C.coord}" font-family="Arial, sans-serif" font-size="34" font-weight="700" text-anchor="middle">${rank}</text>`,
    );
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
  <defs>
    <radialGradient id="gWhite" cx="34%" cy="28%" r="80%">
      <stop offset="0%" stop-color="${C.white}"/>
      <stop offset="52%" stop-color="${C.whiteMid}"/>
      <stop offset="100%" stop-color="#cbb794"/>
    </radialGradient>
    <radialGradient id="gBlack" cx="34%" cy="28%" r="80%">
      <stop offset="0%" stop-color="#4d5666"/>
      <stop offset="55%" stop-color="${C.black}"/>
      <stop offset="100%" stop-color="${C.blackDeep}"/>
    </radialGradient>
    <filter id="sh" x="-40%" y="-40%" width="180%" height="180%">
      <feDropShadow dx="0" dy="6" stdDeviation="6" flood-color="#000" flood-opacity="0.4"/>
    </filter>
  </defs>
  <rect width="${SIZE}" height="${SIZE}" fill="${C.bg}"/>
  <rect x="10" y="10" width="${SIZE - 20}" height="${SIZE - 20}" rx="26" fill="${C.frame}" stroke="${C.frameEdge}" stroke-width="6"/>
  <g transform="translate(${PAD} ${PAD})">
    <g>${squares.join('')}</g>
    ${pieces.join('')}
    ${coords.join('')}
  </g>
</svg>`;
}

/* --- Yozish --------------------------------------------------------------- */

/** Variantlari to'liq yig'ilgan masalalar (id keyin beriladi). */
const ready: {
  fen: string;
  theme: string;
  best: string;
  poll: { options: string[]; correct: number };
}[] = [];

for (const item of chosen) {
  if (ready.length >= COUNT) break;
  const pos = parseFen(item.fen);
  // Dvigatel ham aynan shu yurishni eng kuchli deb tasdiqlasin.
  const check = search(pos, { depth: 10, timeMs: 500 });
  if (!check.move || check.score < 150 || moveNotation(check.move) !== moveNotation(item.move)) {
    rejected['engine'] = (rejected['engine'] ?? 0) + 1;
    continue;
  }
  const poll = buildPoll({ fen: item.fen }, pos, item.move);
  if (!poll) {
    rejected['no-options'] = (rejected['no-options'] ?? 0) + 1;
    continue;
  }
  ready.push({ fen: item.fen, theme: item.theme, best: moveNotation(item.move), poll });
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

/** @type {{ id: string, fen: string, theme: string, best: string, options: { key: string, move: string, ok: boolean }[] }[]} */
const puzzles = [];
/** @type {Record<string, { options: string[], correct: number }>} */
const polls = {};

for (let i = 0; i < ready.length; i += 1) {
  const id = `q${String(i + 1).padStart(2, '0')}`;
  const item = ready[i];
  puzzles.push({
    id,
    fen: item.fen,
    theme: item.theme,
    best: item.best,
    options: item.poll.options.map((move, n) => ({
      key: 'ABCD'[n],
      move,
      ok: n === item.poll.correct,
    })),
  });
  polls[id] = item.poll;

  const svg = boardSvg(item.fen);
  await sharp(Buffer.from(svg))
    .png({ compressionLevel: 9 })
    .toFile(join(OUT, `${id}.png`));
}

const head = [
  '/**',
  ' * Kunlik masalalar (Telegram bot) — TEKSHIRILGAN.',
  ' *',
  " * Manba: `public/data/puzzles-1..4.json` (haqiqiy o'yin pozitsiyalari).",
  " * Har masala `bun scripts/gen-puzzle-assets.ts` bilan dvigatel orqali tekshirilgan:",
  " *   • oq tomonda urish bor va eng ko'p dona uriladi (majburiy qoida);",
  ' *   • eng ko\'p urish yagona — javob bitta;',
  " *   • variantlar — faqat birinchi qadam (`c3-d4`, `b8:d6`) — hammasi bir xil uzunlikda;",
  " *   • `fen` dagi donalar yurish bilan 100% mos.",
  ' *',
  " * @typedef {{ id: string, fen: string, theme: string, best: string,",
  " *   options: Array<{ key: 'A'|'B'|'C'|'D', move: string, ok: boolean }> }} BotPuzzle",
  ' */',
  '',
  '/** @type {BotPuzzle[]} */',
  'export const PUZZLES = [',
];
for (const p of puzzles) {
  head.push('  {');
  head.push(`    id: ${JSON.stringify(p.id)},`);
  head.push(`    fen: ${JSON.stringify(p.fen)},`);
  head.push(`    theme: ${JSON.stringify(p.theme)},`);
  head.push(`    best: ${JSON.stringify(p.best)},`);
  head.push('    options: [');
  for (const o of p.options) {
    head.push(`      { key: ${JSON.stringify(o.key)}, move: ${JSON.stringify(o.move)}, ok: ${o.ok} },`);
  }
  head.push('    ],');
  head.push('  },');
}
head.push('];', '');
writeFileSync(join(ROOT, 'api', '_puzzles.js'), head.join('\n'), 'utf8');

const pollFile = [
  '/**',
  ' * Quiz variantlari (avtomatik yaratilgan).',
  ' *',
  " * Manba: `bun scripts/gen-puzzle-assets.ts`. Har masalada 1 to'g'ri va",
  " * 3 chalg'ituvchi bor; hammasi bitta yurish va o'sha taxtadagi donalarga tegishli.",
  ' *',
  ' * @typedef {{ options: string[], correct: number }} PuzzlePoll',
  ' */',
  '',
  '/** @type {Record<string, PuzzlePoll>} */',
  'export const PUZZLE_POLLS = {',
];
for (const [id, poll] of Object.entries(polls)) {
  pollFile.push(`  ${id}: { correct: ${poll.correct}, options: [`);
  for (const option of poll.options) pollFile.push(`    ${JSON.stringify(option)},`);
  pollFile.push('  ] },');
}
pollFile.push('};', '');
writeFileSync(join(ROOT, 'api', '_puzzlepoll.js'), pollFile.join('\n'), 'utf8');

/* --- Hisobot -------------------------------------------------------------- */

console.log(`nomzod: ${rows.length}, tanlandi: ${puzzles.length}`);
console.log(`rad etildi: ${JSON.stringify(rejected)}`);

/* Yakuniy nazorat: har masalada javob — yagona eng ko'p urish, donalar taxtada. */
let passed = 0;
for (const p of puzzles) {
  const pos = parseFen(p.fen);
  const captures = legalMoves(pos).filter((m) => m.caps.length > 0);
  const max = Math.max(0, ...captures.map((m) => m.caps.length));
  const bests = captures.filter((m) => m.caps.length === max);
  const ok = bests.length === 1 && moveNotation(bests[0]) === p.best;
  const chainOk = p.best.split(':').every((name, i, all) => i === all.length - 1 || name !== all[i + 1]);
  const marks = p.options.filter((o) => o.ok);
  const single = p.options.every((o) => /^[a-h][1-8][-:][a-h][1-8]$/.test(o.move));
  const pollOk =
    marks.length === 1 &&
    p.options.length === 4 &&
    single &&
    marks[0].move === firstStep(bests[0]);
  if (ok && chainOk && pollOk) passed += 1;
  else console.log(`❌ ${p.id}: yurish mos emas (${p.best})`);
}
const chainMax = Math.max(...puzzles.map((p) => (p.best.match(/:/g) ?? []).length));
console.log(`tekshiruv: ${passed}/${puzzles.length} masala yagona eng ko'p urishga ega (eng uzun zanjir: ${chainMax} ta dona)`);
console.log(`rasm: ${puzzles.length} ta -> public/puzzles/`);
console.log(`variant: ${Object.keys(polls).length} ta masala -> api/_puzzlepoll.js`);
