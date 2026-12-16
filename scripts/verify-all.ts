#!/usr/bin/env bun
/**
 * Barcha masalalarni (har birini, tanlab emas) chuqur yagonalik tekshiruvidan o'tkazadi.
 *
 * Har bir bizning yurish uchun:
 *   • dvigatel shu chuqurlikda aynan shu yurishni eng kuchli deb topishi shart
 *     (Oson 10, O'rta 12, Qiyin 14 qatlam);
 *   • boshqa har qanday qonuniy yurish bahosi bundan 100 sentipawn (1 tosh)
 *     yoki undan ko'p kuchsiz bo'lishi shart.
 *
 * Vaqt chegarasi katta qilib qo'yilgan — qidiruv to'liq chuqurlikka yetadi.
 * Noto'g'ri (muqobil yechimli) topilgan masalalar JSON ko'rinishida chiqadi.
 *
 * Ishga tushirish:
 *   bun scripts/verify-all.ts --shard=0/12 --out=.tmp/verify-all/out-0.json
 */
import { promises as fs } from 'node:fs';
import {
  type Move,
  type Position,
  applyMove,
  legalMoves,
  moveNotation,
  parseFen,
  parseMove,
} from '../src/engine/rules';
import { search } from '../src/engine/ai';

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? '1'] as const;
  }),
);
const [shardRaw, ofRaw] = (args.get('shard') ?? '0/1').split('/');
const shard = Number(shardRaw) || 0;
const of = Math.max(1, Number(ofRaw) || 1);
const outPath = args.get('out') ?? '';

interface P {
  id: string;
  fen: string;
  best: string;
  line: string[];
  level: number;
  theme: string;
}

const puzzles: P[] = [];
for (let lv = 1; lv <= 3; lv += 1) {
  puzzles.push(...(JSON.parse(await fs.readFile(`public/data/puzzles-${lv}.json`, 'utf8')) as P[]));
}
const list = puzzles.filter((_, i) => i % of === shard);

const same = (a: Move, b: Move) => moveNotation(a) === moveNotation(b);
const mainDepth = (level: number) => (level === 1 ? 10 : level === 2 ? 12 : 14);
const mainTime = (level: number) => (level === 1 ? 30_000 : level === 2 ? 45_000 : 60_000);
const altTime = 10_000;

const bad: Array<{ id: string; fen: string; level: number; reason: string }> = [];
let unresolved = 0;

for (const p of list) {
  const pos0 = parseFen(p.fen);
  let pos: Position = pos0;
  let reason = '';
  try {
    for (let i = 0; i < p.line.length; i += 2) {
      const chosen = parseMove(pos, p.line[i]);
      if (!chosen) {
        reason = `illegal@${i}`;
        break;
      }
      const legal = legalMoves(pos);
      if (legal.length === 1) {
        if (!same(legal[0], chosen)) {
          reason = `only-move@${i}`;
          break;
        }
      } else {
        const res = search(pos, { depth: mainDepth(p.level), timeMs: mainTime(p.level) });
        if (!res.move) {
          reason = `no-move@${i}`;
          break;
        }
        if (res.depth < mainDepth(p.level) && Math.abs(res.score) < 99_000) {
          unresolved += 1;
          reason = `timeout-main@${i}`;
          break;
        }
        if (!same(res.move, chosen)) {
          reason = `alt-best@${i}(${moveNotation(res.move)})`;
          break;
        }
        for (const alt of legal) {
          if (same(alt, chosen)) continue;
          const altRes = search(applyMove(pos, alt), { depth: 6, timeMs: altTime });
          if (altRes.depth < 6 && Math.abs(altRes.score) < 99_000) {
            unresolved += 1;
            reason = `timeout-alt@${i}`;
            break;
          }
          if (-altRes.score >= res.score - 100) {
            reason = `alt-close@${i}(${moveNotation(alt)}=${-altRes.score},best=${res.score})`;
            break;
          }
        }
        if (reason) break;
      }
      pos = applyMove(pos, chosen);
      if (i + 1 < p.line.length) {
        const reply = parseMove(pos, p.line[i + 1]);
        if (!reply) {
          reason = `illegal-reply@${i + 1}`;
          break;
        }
        pos = applyMove(pos, reply);
      }
    }
  } catch (err) {
    reason = `error:${String(err)}`;
  }
  if (reason) bad.push({ id: p.id, fen: p.fen, level: p.level, reason });
  if ((bad.length + unresolved) % 25 === 0 && false) console.log('progress', p.id);
  if ((list.indexOf(p) + 1) % 25 === 0) {
    console.log(JSON.stringify({ shard, done: list.indexOf(p) + 1, total: list.length, bad: bad.length, unresolved }));
  }
}

const result = { shard, of, checked: list.length, unresolved, bad };
if (outPath) await fs.writeFile(outPath, JSON.stringify(result), 'utf8');
console.log(JSON.stringify(result));
