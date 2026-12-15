#!/usr/bin/env bun
/**
 * `data/raw/damki/problems-all.json` dagi kompozitsiyalarni tekshiradi va
 * 4-darajaning boshiga qo'shadi.
 *
 * Har bir masala:
 *   • sayt yozuvidagi FEN shu ilovaning yozuviga o'giriladi (1–32 -> a1–h8);
 *   • yechim yurushlari qoidalar dvigatelida tekshiriladi;
 *   • dvigatel eng kuchli yurish deb aynan yechimning birinchi yurishini tanlashi shart;
 *   • takroriy pozitsiyalar tashlanadi.
 *
 * Ishga tushirish:
 *   bun scripts/build-composed.ts --shard=0/4   (parallel tekshiruv)
 *   bun scripts/build-composed.ts --merge       (natijalarni bazaga qo'shish)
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
const RAW = path.resolve('data', 'raw', 'damki', 'problems-all.json');
const TMP = path.resolve('.tmp', 'composed');
const MAX_LEVEL = 2000;

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? '1'] as const;
  }),
);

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
  kind?: string;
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

const raw = JSON.parse(await fs.readFile(RAW, 'utf8')) as Raw[];
let existingComposed: Puzzle[] = [];
try {
  existingComposed = JSON.parse(await fs.readFile(path.join(DATA, 'composed.json'), 'utf8')) as Puzzle[];
} catch {
  existingComposed = [];
}

/* ------------------------------------------------------------------ shard */

if (!args.has('merge')) {
  const [shardRaw, ofRaw] = (args.get('shard') ?? '0/1').split('/');
  const shard = Number(shardRaw) || 0;
  const of = Math.max(1, Number(ofRaw) || 1);
  await fs.mkdir(TMP, { recursive: true });

  const seenComposed = new Set(existingComposed.map((p) => p.fen));
  const seen = new Set<string>(seenComposed);
  const out: Puzzle[] = [];
  const skip: Record<string, number> = {};
  const bump = (why: string) => {
    skip[why] = (skip[why] ?? 0) + 1;
  };

  for (let idx = 0; idx < raw.length; idx += 1) {
    if (idx % of !== shard) continue;
    const row = raw[idx];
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
    const fen = toFen(parseFen(convertFen(row.fen)));
    if (seen.has(fen)) {
      bump('takror');
      continue;
    }
    seen.add(fen);
    // Kompozitsiya: birinchi yurish aniq yutqazmasligi va yagona bo'lishi shart.
    const pos0 = parseFen(fen);
    const afterOur = applyMove(pos0, moves[0]);
    const oppRes = search(afterOur, { depth: 7, timeMs: 320 });
    const ourAdv = -oppRes.score;
    if (ourAdv < 60) {
      bump('yutqazmaydigan yurish emas');
      continue;
    }
    let unique = true;
    for (const alt of legalMoves(pos0)) {
      if (alt.from === moves[0].from && alt.to === moves[0].to && alt.caps.length === moves[0].caps.length) continue;
      const altOpp = search(applyMove(pos0, alt), { depth: 4, timeMs: 70 });
      if (-altOpp.score >= ourAdv - 60) {
        unique = false;
        break;
      }
    }
    if (!unique) {
      bump('bir nechta yechim');
      continue;
    }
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
      kind: 'composed',
      src: {
        w: row.author || 'Muallif noma\u0027lum',
        b: '64.damki.net',
        elo: 0,
        date: '',
        event: row.label || 'Kompozitsiya',
        site: '64.damki.net',
      },
    });
    if (out.length % 10 === 0) console.log(`shard ${shard}: ${out.length} qabul qilindi`);
  }

  await fs.writeFile(path.join(TMP, `shard-${shard}.json`), JSON.stringify(out), 'utf8');
  console.log(`shard ${shard} done: ${out.length} ta qabul qilindi`);
  console.log('sabablar:', skip);
  process.exit(0);
}

/* ------------------------------------------------------------------ merge */

const shardFiles = (await fs.readdir(TMP)).filter((f) => /^shard-\d+\.json$/.test(f)).sort();
const existingFens = new Set(existingComposed.map((p) => p.fen));
const fresh: Puzzle[] = [];
for (const file of shardFiles) {
  const rows = JSON.parse(await fs.readFile(path.join(TMP, file), 'utf8')) as Puzzle[];
  for (const row of rows) {
    if (existingFens.has(row.fen)) continue;
    existingFens.add(row.fen);
    fresh.push(row);
  }
}
console.log(`yangi kompozitsiya: ${fresh.length} ta (${shardFiles.length} shard)`);
if (!fresh.length) process.exit(0);

const allComposed = [...existingComposed, ...fresh];
await fs.writeFile(path.join(DATA, 'composed.json'), JSON.stringify(allComposed), 'utf8');
console.log(`composed.json: ${allComposed.length} ta`);
