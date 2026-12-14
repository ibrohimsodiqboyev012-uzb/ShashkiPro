#!/usr/bin/env bun
/**
 * `data/raw/damki/problems.json` dagi kompozitsiyalarni tekshiradi va
 * 4-darajaning eng boshiga qo'shadi.
 *
 * Har bir masala:
 *   • sayt yozuvidagi FEN shu ilovaning yozuviga o'giriladi (1–32 -> a1–h8);
 *   • yechim yurushlari qoidalar dvigatelida tekshiriladi;
 *   • dvigatel eng kuchli yurish deb aynan yechimning birinchi yurishini tanlashi shart;
 *   • takroriy pozitsiyalar tashlanadi.
 *
 * Ishga tushirish: `bun scripts/build-composed.ts`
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
  sqName,
  toFen,
} from '../src/engine/rules';
import { search } from '../src/engine/ai';

const DATA = path.resolve('public', 'data');
const RAW = path.resolve('data', 'raw', 'damki', 'problems.json');
const MAX_LEVEL = 2000;

interface Raw {
  id: number;
  fen: string;
  label: string;
  rating: number;
  author: string;
  goal: string;
  line: string[];
  result: string;
}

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

/** `W:W7,11:B6,13` -> `W:Wg2,Wc3:Bf2,...` */
function convertFen(raw: string): string {
  const parts = raw.trim().split(':');
  const turn = /^[WB]$/i.test(parts[0] ?? '') ? parts.shift()!.toUpperCase() : 'W';
  const groups = parts.map((part) => {
    const color = /^[WB]/i.test(part) ? part[0].toUpperCase() : '';
    const body = color ? part.slice(1) : part;
    const squares = body
      .split(/[,;\s]+/)
      .filter(Boolean)
      .map((token) => {
        const n = Number(token.replace(/[^0-9]/g, ''));
        if (!Number.isFinite(n) || n < 1 || n > 32) return null;
        // 64.damki.net numbering is top-to-bottom; convert to this engine's bottom-to-top.
        const nStd = 29 - 4 * ((n - 1) >> 2) + ((n - 1) & 3);
        const r = (nStd - 1) >> 2;
        const d = (nStd - 1) & 3;
        const sq = r * 8 + d * 2 + (r % 2);
        return sqName(sq);
      })
      .filter((s): s is string => Boolean(s));
    return `${color}${squares.join(',')}`;
  });
  return `${turn}:${groups.join(':')}`;
}

const toNotation = (token: string) => token.replace(/x/gi, ':').toLowerCase();

/** Boshqa har qanday yurish eng kuchli yurishdan sezilarli kuchsizroq bo'lishi shart. */
function checkUnique(pos: Position, chosen: Move, bestScore: number): boolean {
  for (const alt of legalMoves(pos)) {
    if (alt.from === chosen.from && alt.to === chosen.to && alt.caps.length === chosen.caps.length) continue;
    const after = applyMove(pos, alt);
    const r = search(after, { depth: 4, timeMs: 70 });
    if (-r.score >= bestScore - 100) return false;
  }
  return true;
}

const raw = JSON.parse(await fs.readFile(RAW, 'utf8')) as Raw[];
const level4 = JSON.parse(await fs.readFile(path.join(DATA, 'puzzles-4.json'), 'utf8')) as Puzzle[];
let existingComposed: Puzzle[] = [];
try {
  existingComposed = JSON.parse(await fs.readFile(path.join(DATA, 'composed.json'), 'utf8')) as Puzzle[];
} catch {
  existingComposed = [];
}
const seen = new Set(level4.map((p) => p.fen));
const seenComposed = new Set(existingComposed.map((p) => p.fen));

const out: Puzzle[] = [];
const skip: Record<string, number> = {};
const bump = (why: string) => {
  skip[why] = (skip[why] ?? 0) + 1;
};

let n = 0;
for (const row of raw) {
  if (row.result && row.result !== '1-0') {
    bump('natija 1-0 emas');
    continue;
  }
  let pos: Position;
  try {
    pos = parseFen(convertFen(row.fen));
  } catch {
    bump('fen');
    continue;
  }
  const start = legalMoves(pos);
  if (!start.length) {
    bump('yurish yo\u0027q');
    continue;
  }
  // Yechimni qoidalar bo'yicha o'ynaymiz.
  const moves: Move[] = [];
  let ok = true;
  for (const token of row.line) {
    const move = legalMoves(pos).find((m) => moveNotation(m) === toNotation(token));
    if (!move) {
      ok = false;
      break;
    }
    moves.push(move);
    pos = applyMove(pos, move);
  }
  if (!ok || moves.length < 3) {
    bump('yechim qonuniy emas');
    continue;
  }
  // Kompozitsiyalarda birinchi yurish urish bo'lishi mumkin — bu normal.
  const fen = toFen(parseFen(convertFen(row.fen)));
  if (seen.has(fen)) {
    bump('takror');
    continue;
  }
  // Kompozitsiya: birinchi yurishimiz aniq yutqazmasligi va yagona bo'lishi shart.
  const pos0 = parseFen(fen);
  const afterOur = applyMove(pos0, moves[0]);
  const oppRes = search(afterOur, { depth: 7, timeMs: 320 });
  const ourAdv = -oppRes.score;
  if (ourAdv < 120) {
    bump('yutqazmaydigan yurish emas');
    continue;
  }
  let unique = true;
  for (const alt of legalMoves(pos0)) {
    if (alt.from === moves[0].from && alt.to === moves[0].to && alt.caps.length === moves[0].caps.length) continue;
    const altOpp = search(applyMove(pos0, alt), { depth: 4, timeMs: 70 });
    if (-altOpp.score >= ourAdv - 100) {
      unique = false;
      break;
    }
  }
  if (!unique) {
    bump('bir nechta yechim');
    continue;
  }
  if (seenComposed.has(fen)) {
    bump('takror');
    continue;
  }
  seen.add(fen);
  seenComposed.add(fen);
  n += 1;
  const ourCaps = Math.max(0, ...moves.filter((_, i) => i % 2 === 0).map((m) => m.caps.length));
  out.push({
    id: `k${row.id}`,
    fen,
    best: moveNotation(moves[0]),
    line: moves.map(moveNotation),
    level: 4,
    theme: row.rating >= 9 ? 'Kompozitsiya — ustalar' : 'Kompozitsiya',
    score: Math.round(ourAdv),
    ply: 0,
    caps: ourCaps,
    src: {
      w: row.author || 'Muallif noma\u0027lum',
      b: '64.damki.net',
      elo: 0,
      date: '',
      event: row.label || 'Kompozitsiya',
      site: '64.damki.net',
    },
  });
}

console.log(`kompozitsiya: ${out.length} ta qabul qilindi`);
console.log('sabablar:', skip);

if (!out.length) {
  console.log('yangi masala yo\u0027q — fayllar o\u0027zgarmadi');
  process.exit(0);
}

// Kompozitsiyalar 4-darajaning boshida turadi; eng zaif o'yin masalalari chiqadi.
const keep = Math.max(0, MAX_LEVEL - out.length);
const merged = [...out, ...level4.slice(0, keep)].map((p, i) => ({ ...p, id: `p4-${i + 1}` }));
const allComposed = [...existingComposed, ...out];
await fs.writeFile(path.join(DATA, 'puzzles-4.json'), JSON.stringify(merged), 'utf8');
await fs.writeFile(path.join(DATA, 'composed.json'), JSON.stringify(allComposed), 'utf8');
const meta = JSON.parse(await fs.readFile(path.join(DATA, 'meta.json'), 'utf8')) as {
  puzzlesByLevel: number[];
  puzzles: number;
  source: string;
};
meta.puzzlesByLevel[3] = merged.length;
meta.puzzles = meta.puzzlesByLevel.reduce((s, x) => s + x, 0);
meta.source =
  'lidraughts.org open game exports (Russian draughts, GameType 25) + Plus600 tournament base + 64.damki.net compositions';
await fs.writeFile(path.join(DATA, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
console.log(`4-daraja: ${merged.length} masala (${out.length} kompozitsiya)`);
