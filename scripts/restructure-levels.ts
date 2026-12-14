#!/usr/bin/env bun
/**
 * Masalalarni qurbonlik soni va davom uzunligi bo'yicha qayta saralaydi.
 *
 * Foydalanuvchi talabi:
 *   • 1 ta qurbonlikli masalalar o'chiriladi;
 *   • 2 ta qurbonlikli masalalar oson darajaga tushadi;
 *   • qurbonlik 6 tagacha, davom 20 yurishgacha bo'lishi mumkin.
 *
 * Bu skript mavjud baza (o'yin + kompozitsiya) ni:
 *   1) 1 ta qurbonlikli o'yin masalalarini tashlaydi;
 *   2) qolgan o'yin masalalarini qurbonlik soni, davom uzunligi, urilgan toshlar
 *      va dvigatel bahosi bo'yicha saralaydi;
 *   3) kompozitsiyalarni (64.damki.net) 4-darajaning boshiga qo'yadi.
 *
 * Ishga tushirish: `bun scripts/restructure-levels.ts`
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  type Move,
  type Position,
  applyMove,
  legalMoves,
  moveNotation,
  parseFen,
  parseMove,
} from '../src/engine/rules';

const DATA = path.resolve('public', 'data');

interface Puzzle {
  id: string;
  fen: string;
  best: string;
  line: string[];
  level: number;
  theme: string;
  score: number;
  ply: number;
  caps: number;
  src: { w: string; b: string; elo: number; date: string; event: string; site: string };
}

function sacrificeCount(p: Puzzle): number {
  let pos: Position;
  try {
    pos = parseFen(p.fen);
  } catch {
    return 0;
  }
  let sac = 0;
  for (let i = 0; i < p.line.length; i += 1) {
    const move = legalMoves(pos).find((m) => moveNotation(m) === p.line[i]) ?? parseMove(pos, p.line[i]);
    if (!move) return 0;
    if (i % 2 === 1) sac += move.caps.length;
    pos = applyMove(pos, move);
  }
  return sac;
}

const files = [1, 2, 3, 4].map((n) => path.join(DATA, `puzzles-${n}.json`));
const all: Puzzle[] = (await Promise.all(files.map((f) => fs.readFile(f, 'utf8').then((t) => JSON.parse(t) as Puzzle[])))).flat();

const composed = all.filter((p) => p.src.site === '64.damki.net');
const game = all.filter((p) => p.src.site !== '64.damki.net');

// 1 ta qurbonlikli o'yin masalalarini tashlaymiz (foydalanuvchi talabi).
const kept = game.filter((p) => sacrificeCount(p) >= 2);
console.log(`o'yin masalalari: ${game.length} -> ${kept.length} (1 ta qurbonlikli ${game.length - kept.length} ta o'chirildi)`);

// Qiyinlik kaliti: qurbonlik soni, davom uzunligi, urilgan toshlar, baho.
function difficulty(p: Puzzle): number {
  const sac = sacrificeCount(p);
  const wipe = p.score >= 5000 ? 1 : 0;
  return sac * 1000 + (p.line.length - 3) * 120 + p.caps * 80 + wipe * 400 + Math.min(1500, p.score) / 10;
}

kept.sort((a, b) => difficulty(b) - difficulty(a));
const n = kept.length;
const perLevel = Math.ceil(n / 4);
const levels: Puzzle[][] = [[], [], [], []];
kept.forEach((p, i) => {
  const lvl = Math.min(3, Math.floor(i / perLevel));
  levels[lvl].push({ ...p, level: lvl + 1 });
});

// Kompozitsiyalar 4-darajaning boshiga qo'yiladi (eng qiyin).
const level4 = [...composed.map((p) => ({ ...p, level: 4 })), ...levels[3]];
levels[3] = level4;

for (let lvl = 0; lvl < 4; lvl += 1) {
  const list = levels[lvl].map((p, i) => ({ ...p, id: `p${lvl + 1}-${i + 1}` }));
  await fs.writeFile(path.join(DATA, `puzzles-${lvl + 1}.json`), JSON.stringify(list), 'utf8');
  const sacs = list.map(sacrificeCount);
  const maxSac = Math.max(0, ...sacs);
  const maxDepth = Math.max(0, ...list.map((p) => p.line.length));
  console.log(
    `L${lvl + 1}: ${list.length} masala | qurbonlik 2..${maxSac} | max davom ${maxDepth} | kompozitsiya ${list.filter((p) => p.src.site === '64.damki.net').length}`,
  );
}

const meta = JSON.parse(await fs.readFile(path.join(DATA, 'meta.json'), 'utf8')) as {
  puzzles: number;
  puzzlesByLevel: number[];
  source: string;
};
meta.puzzlesByLevel = levels.map((l) => l.length);
meta.puzzles = meta.puzzlesByLevel.reduce((s, x) => s + x, 0);
meta.source =
  'lidraughts.org open game exports (Russian draughts, GameType 25) + Plus600 tournament base + 64.damki.net compositions; 1-sacrifice puzzles removed';
await fs.writeFile(path.join(DATA, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
console.log(`jami: ${meta.puzzles} (${meta.puzzlesByLevel.join('/')})`);
