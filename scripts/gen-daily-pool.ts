#!/usr/bin/env bun
/**
 * Botning kunlik masalalar ro'yxatini (`api/_puzzles.js`) to'liq baza bo'yicha yasaydi:
 * `public/data/puzzles-1..3.json` (2638 ta masala) dan 4 variantli quizga
 * mos keladiganlarini oladi. Avvalgi 60 ta `q01..q60` masala (rasmi bor)
 * ro'yxat boshida qoladi, qolganlari `p1-1` kabi id bilan qo'shiladi.
 *
 * Bu skript dvigatel qidiruvini qayta yugurtirmaydi: baza allaqachon chuqur
 * tekshirilgan, faqat birinchi yurish va 4 variant (1 to'g'ri + 3 xato) yasaladi.
 *
 * Ishga tushirish: `bun scripts/gen-daily-pool.ts`
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { legalMoves, moveNotation, parseFen } from '../src/engine/rules';
import { PUZZLES as OLD_PUZZLES } from '../api/_puzzles.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ARGS = new Set(process.argv.slice(2));
/** Faqat rasm yasash (`--images-only`), mavjud rasmlarni qayta yozish (`--force-images`). */
const IMAGES_ONLY = ARGS.has('--images-only');
const FORCE_IMAGES = IMAGES_ONLY || ARGS.has('--force-images');
const LEVEL_NAME: Record<number, string> = { 1: 'Oson', 2: "O'rta", 3: 'Qiyin' };

type Row = {
  id: string;
  fen: string;
  best: string;
  line: string[];
  level?: number;
  theme?: string;
};
type BotPuzzle = {
  id: string;
  fen: string;
  theme: string;
  best: string;
  line: string[];
  options: Array<{ key: string; move: string; ok: boolean }>;
};

const rows: Row[] = [1, 2, 3].flatMap((n) =>
  JSON.parse(readFileSync(join(ROOT, 'public', 'data', `puzzles-${n}.json`), 'utf8')),
);

/** Yurishning faqat birinchi qadami: `c3-d4` yoki `b8:d6`. */
function firstStep(move: ReturnType<typeof legalMoves>[number]): string {
  const sep = move.caps.length ? ':' : '-';
  const parts = moveNotation(move).split(sep);
  return `${parts[0]}${sep}${parts[1]}`;
}

function buildOptions(fen: string, best: string, seedKey: string) {
  const pos = parseFen(fen);
  const legal = legalMoves(pos);
  const move = legal.find((m) => moveNotation(m) === best);
  if (!move) return null;
  const correct = firstStep(move);
  const wrong: string[] = [];
  for (const candidate of legal) {
    const step = firstStep(candidate);
    if (step === correct || wrong.includes(step)) continue;
    wrong.push(step);
  }
  // Ba'zi masalalarda qonuniy yurishlar 4 tadan kam: qolgan variantlarni
  // o'z donalarining taxtadagi mumkin bo'lgan yurishlaridan to'ldiramiz.
  if (wrong.length < 3) {
    const black = /^B:/i.test(fen.trim());
    const own = black ? [3, 4] : [1, 2];
    const names = 'abcdefgh';
    const pseudo: string[] = [];
    for (let sq = 0; sq < 64; sq += 1) {
      const piece = pos.board[sq];
      if (!piece || !own.includes(piece)) continue;
      const file = sq & 7;
      const rank = sq >> 3;
      const king = piece === 2 || piece === 4;
      const fwd = black ? -1 : 1;
      const dirs: Array<[number, number]> = king
        ? [[1, 1], [1, -1], [-1, 1], [-1, -1]]
        : [[1, fwd], [-1, fwd], [1, -fwd], [-1, -fwd]];
      const from = `${names[file]}${rank + 1}`;
      for (const [df, dr] of dirs) {
        const steps = king ? [1, 2, 3] : [1, 2, 3];
        for (const n of steps) {
          const f = file + df * n;
          const r = rank + dr * n;
          if (f < 0 || f > 7 || r < 0 || r > 7) continue;
          if (pos.board[r * 8 + f] !== 0) continue;
          const step = `${from}-${names[f]}${r + 1}`;
          if (step !== correct && !wrong.includes(step) && !pseudo.includes(step)) pseudo.push(step);
        }
      }
    }
    for (const step of pseudo) {
      if (wrong.length >= 3) break;
      if (step !== correct && !wrong.includes(step)) wrong.push(step);
    }
  }
  if (wrong.length < 3) return null;
  const options = [correct, ...wrong.slice(0, 3)];
  let seed = 0;
  const text = `${seedKey}${options.join('')}`;
  for (const ch of text) seed = (seed * 31 + ch.charCodeAt(0)) % 2147483647;
  for (let i = options.length - 1; i > 0; i -= 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const j = seed % (i + 1);
    [options[i], options[j]] = [options[j], options[i]];
  }
  return { options, correct: options.indexOf(correct) };
}

const puzzles: BotPuzzle[] = [];
const seenFens = new Set<string>();

// Avval rasmi bor 60 ta masala (q01..q60) — tartib va rasm saqlanadi.
for (const old of OLD_PUZZLES as BotPuzzle[]) {
  if (!/^q\d{2}$/.test(old.id)) continue;
  if (seenFens.has(old.fen)) continue;
  seenFens.add(old.fen);
  puzzles.push(old);
}

let skipped = 0;
for (const row of rows) {
  const fen = String(row.fen ?? '').trim();
  if (!fen || seenFens.has(fen)) continue;
  const best = String(row.best ?? row.line?.[0] ?? '').trim();
  const poll = buildOptions(fen, best, fen);
  if (!poll) {
    skipped += 1;
    continue;
  }
  seenFens.add(fen);
  const level = Number(row.level) || 1;
  puzzles.push({
    id: String(row.id),
    fen,
    theme: `${LEVEL_NAME[level] ?? 'Masala'} · ${String(row.theme ?? '').trim() || 'Kombinatsiya'}`,
    best,
    line: row.line.map(String),
    options: poll.options.map((move, n) => ({ key: 'ABCD'[n], move, ok: n === poll.correct })),
  });
}

const head = [
  '/**',
  ' * Kunlik masalalar (Telegram bot) — AVTOMATIK YARATILGAN.',
  ' *',
  ' * Manba: `public/data/puzzles-1..3.json` (to‘liq baza) + rasmi bor `q01..q60`.',
  ' * Qayta yasash: `bun scripts/gen-daily-pool.ts`.',
  ' * Har masalada 1 to‘g‘ri va 3 xato variant (birinchi yurish qadami) bor.',
  ' *',
  " * @typedef {{ id: string, fen: string, theme: string, best: string, line: string[],",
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
  head.push(`    line: ${JSON.stringify(p.line)},`);
  head.push('    options: [');
  for (const o of p.options) {
    head.push(`      { key: ${JSON.stringify(o.key)}, move: ${JSON.stringify(o.move)}, ok: ${o.ok} },`);
  }
  head.push('    ],');
  head.push('  },');
}
head.push('];', '');
if (!IMAGES_ONLY) writeFileSync(join(ROOT, 'api', '_puzzles.js'), head.join('\n'), 'utf8');

console.log(`jami: ${puzzles.length} masala (o'tkazib yuborildi: ${skipped}) -> api/_puzzles.js`);

/* --- Taxta rasmlari (barcha masalalar uchun, 540px, kichik PNG) ----------- */

const OUT = join(ROOT, 'public', 'puzzles');
mkdirSync(OUT, { recursive: true });

const SIZE = 1080;
const CELL = 116;
const BOARD = CELL * 8; // 928
const PAD = (SIZE - BOARD) / 2; // 76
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
const FILES = 'abcdefgh';

function disc(cx: number, cy: number, r: number, white: boolean, king: boolean): string {
  const body = white
    ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#gWhite)" stroke="${C.whiteRim}" stroke-width="${r * 0.11}"/>
       <circle cx="${cx}" cy="${cy}" r="${r * 0.76}" fill="none" stroke="rgba(141,116,85,.35)" stroke-width="${r * 0.07}"/>`
    : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#gBlack)" stroke="${C.blackRim}" stroke-width="${r * 0.11}"/>
       <circle cx="${cx}" cy="${cy}" r="${r * 0.76}" fill="none" stroke="${C.gold}" stroke-width="${r * 0.07}" opacity="0.7"/>`;
  if (!king) return `<g filter="url(#sh)">${body}</g>`;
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

function boardSvg(fen: string): string {
  const pos = parseFen(fen);
  const squares: string[] = [];
  const pieces: string[] = [];
  for (let row = 0; row < 8; row += 1) {
    const rank = 7 - row;
    for (let file = 0; file < 8; file += 1) {
      const dark = (file + rank) % 2 === 0;
      squares.push(
        `<rect x="${file * CELL}" y="${row * CELL}" width="${CELL}" height="${CELL}" fill="${dark ? C.dark : C.light}"/>`,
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
      `<text x="${file * CELL + CELL / 2}" y="${BOARD + 42}" fill="${C.coord}" font-family="Arial, sans-serif" font-size="34" font-weight="700" text-anchor="middle">${FILES[file]}</text>`,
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

let images = 0;
for (const p of puzzles) {
  const target = join(OUT, `${p.id}.png`);
  if (!FORCE_IMAGES && existsSync(target)) continue;
  const svg = boardSvg(p.fen);
  await sharp(Buffer.from(svg))
    .png({ compressionLevel: 9, palette: true, quality: 80, effort: 5 })
    .toFile(target);
  images += 1;
  if (images % 300 === 0) console.log(`rasm: ${images} ta yasaldi`);
}
console.log(`yangi rasm: ${images} ta -> public/puzzles/ (jami ${puzzles.length})`);
