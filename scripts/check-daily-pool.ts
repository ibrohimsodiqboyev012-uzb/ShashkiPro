#!/usr/bin/env bun
/**
 * Kunlik masalalar to'plamini tekshiradi:
 *   1) har bir masalaning FEN, yurishlar ketma-ketligi va `best` yurishi qonuniy;
 *   2) 4 ta variant: 1 to'g'ri (birinchi yurish), takror yo'q, format to'g'ri;
 *   3) har bir masalaning PNG rasmi bor, 540x540 va taxtadagi donalar FEN bilan mos.
 *
 * Ishga tushirish: `bun scripts/check-daily-pool.ts`
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { applyMove, legalMoves, moveNotation, parseFen, parseMove } from '../src/engine/rules';
import { PUZZLES } from '../api/_puzzles.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'public', 'puzzles');

type BotPuzzle = (typeof PUZZLES)[number];

function firstStep(move: ReturnType<typeof legalMoves>[number]): string {
  const sep = move.caps.length ? ':' : '-';
  const parts = moveNotation(move).split(sep);
  return `${parts[0]}${sep}${parts[1]}`;
}

const problems: string[] = [];
const ids = new Set<string>();
const fens = new Set<string>();
let lineOk = 0;
let optionsOk = 0;
let imagesOk = 0;
let pseudoWrong = 0;

for (const p of PUZZLES as BotPuzzle[]) {
  const id = String(p.id);
  if (ids.has(id)) problems.push(`${id}: id takror`);
  ids.add(id);
  if (fens.has(p.fen)) problems.push(`${id}: FEN takror`);
  fens.add(p.fen);

  // 1) Yechim qonuniy va birinchi yurish `best` ga mos.
  let lineGood = true;
  try {
    let pos = parseFen(p.fen);
    const legal = legalMoves(pos);
    const first = parseMove(pos, p.best);
    if (!first) {
      problems.push(`${id}: best yurish qonuniy emas (${p.best})`);
      lineGood = false;
    } else if (legalLacks(legal, moveNotation(first))) {
      problems.push(`${id}: best qonuniy yurishlar orasida yo'q (${p.best})`);
      lineGood = false;
    }
    if (p.best !== p.line[0]) {
      problems.push(`${id}: best !== line[0]`);
      lineGood = false;
    }
    for (let i = 0; i < p.line.length; i += 1) {
      const mv = parseMove(pos, p.line[i]);
      if (!mv) {
        problems.push(`${id}: ${i + 1}-yurish qonuniy emas (${p.line[i]})`);
        lineGood = false;
        break;
      }
      pos = applyMove(pos, mv);
    }
  } catch (err) {
    problems.push(`${id}: FEN o'qilmadi (${String(err)})`);
    lineGood = false;
  }
  if (lineGood) lineOk += 1;

  // 2) Variantlar.
  const opts = Array.isArray(p.options) ? p.options : [];
  const okMarks = opts.filter((o) => o.ok);
  const unique = new Set(opts.map((o) => o.move));
  const formatOk = opts.every((o) => /^[a-h][1-8][-:][a-h][1-8]$/.test(o.move));
  const keysOk = opts.map((o) => o.key).join('') === 'ABCD';
  let optsGood = opts.length === 4 && okMarks.length === 1 && unique.size === 4 && formatOk && keysOk;
  if (optsGood && lineGood) {
    const pos = parseFen(p.fen);
    const legal = legalMoves(pos);
    const legalSteps = new Set(legal.map(firstStep));
    const expected = firstStep(parseMove(pos, p.best)!);
    if (okMarks[0].move !== expected) {
      problems.push(`${id}: to'g'ri variant ${okMarks[0].move} !== ${expected}`);
      optsGood = false;
    }
    for (const o of opts) {
      if (o.ok) continue;
      if (!legalSteps.has(o.move)) pseudoWrong += 1;
    }
  } else if (!optsGood) {
    problems.push(`${id}: variantlar noto'g'ri (${opts.length} ta, to'g'ri ${okMarks.length}, unikal ${unique.size})`);
  }
  if (optsGood) optionsOk += 1;

  // 3) Rasm: mavjudligi, o'lchami va taxta FEN bilan mosligi.
  const file = join(DIR, `${id}.png`);
  if (!existsSync(file)) {
    problems.push(`${id}: rasm fayli yo'q`);
    continue;
  }
  try {
    const img = sharp(file);
    const meta = await img.metadata();
    if (meta.width !== 1080 || meta.height !== 1080) {
      problems.push(`${id}: rasm o'lchami ${meta.width}x${meta.height}`);
      continue;
    }
    const raw = await img.raw().toBuffer({ resolveWithObject: true });
    const ch = raw.info.channels;
    const at = (x: number, y: number) => {
      const i = (y * raw.info.width + x) * ch;
      return [raw.data[i], raw.data[i + 1], raw.data[i + 2]] as [number, number, number];
    };
    const pos = parseFen(p.fen);
    const CELL = 116;
    const PAD = 76;
    const lumAt = (x: number, y: number) => {
      const [r, g, b] = at(x, y);
      return 0.299 * r + 0.587 * g + 0.114 * b;
    };
    let imgGood = true;
    for (let row = 0; row < 8 && imgGood; row += 1) {
      const rank = 7 - row;
      for (let f = 0; f < 8; f += 1) {
        const cx = PAD + f * CELL + CELL / 2;
        const cy = PAD + row * CELL + CELL / 2;
        // Dona tanasi (tojdan tashqarida) — markazdan 19 px uzoqda 4 nuqta.
        const body = [
          lumAt(cx - 28, cy - 28),
          lumAt(cx + 28, cy - 28),
          lumAt(cx - 28, cy + 28),
          lumAt(cx + 28, cy + 28),
        ];
        const bodyAvg = body.reduce((a, b) => a + b, 0) / body.length;
        // Dona chegarasi (rim) — markazdan ~24 px uzoqda.
        const rim = Math.min(lumAt(cx - 34, cy - 34), lumAt(cx + 34, cy - 34), lumAt(cx - 34, cy + 34), lumAt(cx + 34, cy + 34));
        let seen: 'white' | 'black' | 'empty';
        if (bodyAvg < 85) seen = 'black';
        else if (bodyAvg > 195 && rim < 175) seen = 'white';
        else seen = 'empty';
        const piece = pos.board[rank * 8 + f];
        const expect: 'white' | 'black' | 'empty' =
          piece === 1 || piece === 2 ? 'white' : piece === 3 || piece === 4 ? 'black' : 'empty';
        if (seen !== expect) {
          problems.push(`${id}: ${'abcdefgh'[f]}${rank + 1} kutilgan ${expect}, rasmda ${seen}`);
          imgGood = false;
          break;
        }
        // Damka (toj) tekshiruvi: toj oltin rangda, markazda ko'rinadi.
        if (piece) {
          const center = lumAt(cx, cy);
          const isKing = piece === 2 || piece === 4;
          if (isKing && piece === 4 && center < 150) {
            problems.push(`${id}: ${'abcdefgh'[f]}${rank + 1} qora damka toji ko'rinmadi`);
            imgGood = false;
            break;
          }
          if (isKing && piece === 2 && (center > 190 || center < 70)) {
            problems.push(`${id}: ${'abcdefgh'[f]}${rank + 1} oq damka toji ko'rinmadi`);
            imgGood = false;
            break;
          }
          if (!isKing && piece === 1 && center < 190) {
            problems.push(`${id}: ${'abcdefgh'[f]}${rank + 1} oq oddiy dona markazi noto'g'ri`);
            imgGood = false;
            break;
          }
          if (!isKing && piece === 3 && center > 90) {
            problems.push(`${id}: ${'abcdefgh'[f]}${rank + 1} qora oddiy dona markazi noto'g'ri`);
            imgGood = false;
            break;
          }
        }
      }
    }
    if (imgGood) imagesOk += 1;
  } catch (err) {
    problems.push(`${id}: rasm o'qilmadi (${String(err)})`);
  }
}

function legalLacks(legal: ReturnType<typeof legalMoves>, notation: string) {
  return !legal.some((m) => moveNotation(m) === notation);
}

console.log(`Jami: ${PUZZLES.length}`);
console.log(`Yechim qonuniy: ${lineOk}/${PUZZLES.length}`);
console.log(`Variantlar to'g'ri: ${optionsOk}/${PUZZLES.length}`);
console.log(`Rasmlar FEN bilan mos: ${imagesOk}/${PUZZLES.length}`);
console.log(`Qonuniy bo'lmagan xato variantlar (kam yurishli masalalarda): ${pseudoWrong}`);
console.log(`Xatolar: ${problems.length}`);
for (const line of problems.slice(0, 40)) console.log(' -', line);
if (problems.length) process.exitCode = 1;
