#!/usr/bin/env bun
/**
 * Masalalar bazasini qat'iy bitta javobga keltiradi.
 *
 * Har pozitsiyada:
 *   • urish majburiy — tinch yurishli masalalar chiqariladi;
 *   • eng ko'p tosh uruvchi yurish YAGONA bo'lishi shart;
 *   • `best` aynan shu yurishga teng bo'lishi shart;
 *   • yechim bitta yurish (`line = [best]`) — boshqa variant qabul qilinmaydi.
 *
 * Ishga tushirish: `bun scripts/refine-puzzles.ts`
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { legalMoves, moveNotation, parseFen } from '../src/engine/rules';

const DATA = resolve('public', 'data');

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

interface Meta {
  generatedAt: string;
  source: string;
  games: number;
  positions: number;
  puzzles: number;
  puzzlesByLevel: number[];
  openings: number;
  openingPositions: number;
  endgames: number;
  archive: number;
  players: number;
}

const meta = JSON.parse(readFileSync(join(DATA, 'meta.json'), 'utf8')) as Meta;
const counts: number[] = [];
let total = 0;
const rejected = { quiet: 0, illegal: 0, ambiguous: 0, mismatch: 0 };

for (let level = 1; level <= 4; level += 1) {
  const file = join(DATA, `puzzles-${level}.json`);
  const rows = JSON.parse(readFileSync(file, 'utf8')) as Puzzle[];
  const kept: Puzzle[] = [];

  for (const puzzle of rows) {
    const pos = parseFen(puzzle.fen);
    const legal = legalMoves(pos);
    const captures = legal.filter((m) => m.caps.length > 0);
    if (!captures.length) {
      rejected.quiet += 1;
      continue;
    }
    const max = Math.max(...captures.map((m) => m.caps.length));
    const bests = captures.filter((m) => m.caps.length === max);
    if (bests.length !== 1) {
      rejected.ambiguous += 1;
      continue;
    }
    const expected = moveNotation(bests[0]);
    if (puzzle.best !== expected) {
      // Eski yozuv boshqa urishni ko'rsatgan: bunday masalani chiqaramiz.
      rejected.mismatch += 1;
      if (!legal.some((m) => moveNotation(m) === puzzle.best)) rejected.illegal += 1;
      continue;
    }
    kept.push({
      ...puzzle,
      best: expected,
      line: [expected],
      caps: max,
      level,
    });
    total += 1;
  }

  writeFileSync(file, JSON.stringify(kept), 'utf8');
  counts.push(kept.length);
  console.log(`level ${level}: ${rows.length} -> ${kept.length}`);
}

meta.puzzles = total;
meta.puzzlesByLevel = counts;
meta.generatedAt = new Date().toISOString();
writeFileSync(join(DATA, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');

console.log(`jami: ${total} (${counts.join('/')})`);
console.log(`chiqarildi: ${JSON.stringify(rejected)}`);
