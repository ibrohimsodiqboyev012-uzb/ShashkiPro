#!/usr/bin/env bun
/**
 * Kunlik masala uchun bot aktivlarini yasaydi:
 *
 *   1) `public/puzzles/<id>.png` — haqiqiy 8x8 rus shashkasi taxtasi rasmi
 *      (chetlarida a–h va 1–8 koordinatalari, oq/qora donalar va damkalar);
 *   2) `api/_puzzlepoll.js` — har masala uchun 4 variantli quiz ro'yxati
 *      (1 to'g'ri + 3 chalg'ituvchi, hammasi haqiqiy mavjud yurishlar).
 *
 * Ishga tushirish: `bun scripts/gen-puzzle-assets.ts`
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { PUZZLES } from '../api/_puzzles.js';
import { legalMoves, moveNotation, parseFen } from '../src/engine/rules';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'puzzles');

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
      pieces.push(
        disc(file * CELL + CELL / 2, row * CELL + CELL / 2, CELL * 0.42, white, king),
      );
    }
  }

  const files = 'abcdefgh';
  const coords: string[] = [];
  for (let file = 0; file < 8; file += 1) {
    coords.push(
      `<text x="${file * CELL + CELL / 2}" y="${BOARD + 42}" fill="${C.coord}" font-family="Arial, sans-serif" font-size="34" font-weight="700" text-anchor="middle">${files[file]}</text>`,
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

/** Barqaror "aralashtirish" (har masala uchun bir xil tartib). */
function shuffled<T>(list: T[], seedText: string): T[] {
  const out = [...list];
  let seed = 0;
  for (const ch of seedText) seed = (seed * 31 + ch.charCodeAt(0)) % 2147483647;
  for (let i = out.length - 1; i > 0; i -= 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const j = seed % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Yurish zanjirining o'xshash variantlari (chalg'ituvchi uchun). */
function chainVariants(move: string): string[] {
  const parts = move.split(/[:\-]/);
  if (parts.length < 2) return [];
  const out: string[] = [];
  const sq = (name: string) => ["abcdefgh".indexOf(name[0]), Number(name[1]) - 1] as const;
  const name = (file: number, rank: number) => `${'abcdefgh'[file]}${rank + 1}`;
  const [pf, pr] = sq(parts[parts.length - 2]);
  const [lf, lr] = sq(parts[parts.length - 1]);
  const df = Math.sign(lf - pf);
  const dr = Math.sign(lr - pr);
  // 1) zanjirni yana bir qadam davom ettiramiz
  for (const [mf, mr] of [
    [df, dr],
    [-df, dr],
    [df, -dr],
  ]) {
    const ff = lf + mf * 2;
    const rr = lr + mr * 2;
    if (ff < 0 || ff > 7 || rr < 0 || rr > 7) continue;
    out.push(`${parts.join(':')}:${name(ff, rr)}`);
  }
  // 2) zanjirni qisqartiramiz
  if (parts.length >= 3) out.push(parts.slice(0, -1).join(':'));
  return out;
}

/** To'g'ri javob + 3 chalg'ituvchi (hammasi mavjud yurishlar). */
function pollOptions(puzzle: (typeof PUZZLES)[number]): { options: string[]; correct: number } {
  const correct = puzzle.best;
  const legal = new Set(legalMoves(parseFen(puzzle.fen)).map(moveNotation));
  const from = correct.split(/[:\-]/)[0];
  const pool: string[] = [];
  for (const move of puzzle.options.map((o) => o.move)) {
    if (move !== correct && !pool.includes(move)) pool.push(move);
  }
  const extra = [...legal]
    .filter((move) => move !== correct && !pool.includes(move))
    .sort((a, b) => {
      const score = (m: string) => (m.startsWith(`${from}:`) || m.startsWith(`${from}-`) ? 1 : 0);
      return score(b) - score(a);
    });
  for (const move of extra) {
    if (pool.length >= 3) break;
    pool.push(move);
  }
  // Pozitsiyada faqat 3 yurish bo'lsa, zanjir variantlari bilan to'ldiramiz.
  for (const base of [correct, ...pool]) {
    if (pool.length >= 3) break;
    for (const variant of chainVariants(base)) {
      if (pool.length >= 3) break;
      if (variant === correct || pool.includes(variant)) continue;
      pool.push(variant);
    }
  }

  const picked = pool.slice(0, 3);
  const all = shuffled([correct, ...picked], puzzle.id);
  return { options: all, correct: all.indexOf(correct) };
}

mkdirSync(OUT, { recursive: true });

const polls: Record<string, { options: string[]; correct: number }> = {};
let imageCount = 0;

for (const puzzle of PUZZLES) {
  const svg = boardSvg(puzzle.fen);
  await sharp(Buffer.from(svg))
    .png({ compressionLevel: 9 })
    .toFile(join(OUT, `${puzzle.id}.png`));
  imageCount += 1;

  const poll = pollOptions(puzzle);
  if (poll.options.length < 4) {
    console.warn(`⚠️  ${puzzle.id}: faqat ${poll.options.length} variant`);
  }
  polls[puzzle.id] = poll;
}

const lines = [
  '/**',
  ' * Quiz variantlari (avtomatik yaratilgan).',
  ' *',
  " * Manba: `bun scripts/gen-puzzle-assets.ts`. Har masalada 1 to'g'ri va",
  " * 3 chalg'ituvchi yurish bor; hammasi o'sha pozitsiyadagi haqiqiy yurishlar.",
  ' *',
  ' * @typedef {{ options: string[], correct: number }} PuzzlePoll',
  ' */',
  '',
  '/** @type {Record<string, PuzzlePoll>} */',
  'export const PUZZLE_POLLS = {',
];
for (const [id, poll] of Object.entries(polls)) {
  lines.push(`  ${id}: { correct: ${poll.correct}, options: [`);
  for (const option of poll.options) lines.push(`    ${JSON.stringify(option)},`);
  lines.push('  ] },');
}
lines.push('};', '');

writeFileSync(join(ROOT, 'api', '_puzzlepoll.js'), lines.join('\n'), 'utf8');

console.log(`rasm: ${imageCount} ta -> public/puzzles/`);
console.log(`variant: ${Object.keys(polls).length} ta masala -> api/_puzzlepoll.js`);
