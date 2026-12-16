#!/usr/bin/env bun
/**
 * O'yinlar bazasidan chuqur (4-10 yurishli) kombinatsiyalarni qazib oladi.
 *
 * Nomzod shartlari (qat'iy):
 *   • tinch boshlanish (urish majburiyati yo'q, birinchi yurish urmaydi);
 *   • yurishlar soni 7–19 yarim yurish (Oson 7/9, O'rta 11/13, Qiyin 15/17/19);
 *   • jami qurbonlik ≥ 2 tosh;
 *   • bizning zanjirli zarbimiz ≥ 2 tosh, oxirgi yurish zarbi ≥ 2 tosh;
 *   • sof foyda: biz urgan toshlar raqib urganidan ko'p;
 *   • yakunda raqibda majburiy qaytar urish yo'q.
 *
 * Keyin har bir nomzod dvigatel bilan tekshiriladi: har bir bizning yurish
 * yagona eng kuchli, yakuniy pozitsiya raqib uchun yutqazuvchi.
 *
 * Ishga tushirish:
 *   bun scripts/mine-deep.ts --shard=0/12 --quota=80/60/45 [--cap=4000]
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
  toFen,
} from '../src/engine/rules';
import { splitGames, gameStartPosition } from '../src/engine/pdn';
import { search } from '../src/engine/ai';

const RAW = path.resolve('data', 'raw', 'lidraughts');
const DATA = path.resolve('public', 'data');
const TMP = path.resolve('.tmp', 'deep2');
const LEN_LEVEL: Record<number, number> = { 7: 1, 9: 1, 11: 2, 13: 2, 15: 3, 17: 3, 19: 3 };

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
  kind: string;
  src: { w: string; b: string; elo: number; date: string; event: string; site: string };
}

interface Cand {
  fen: string;
  line: string[];
  src: Puzzle['src'];
  chainOpp: number;
  branch: number;
  sac: number;
  our: number;
}

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? '1'] as const;
  }),
);

const RELAX_FINAL = args.get('relaxFinal') === '1';
const STRICT = args.get('strict') === '1';
const onlyLevels = args.get('levels') ? new Set(args.get('levels')!.split(',').map(Number)) : null;
const same = (a: Move, b: Move) => moveNotation(a) === moveNotation(b);

/** Har bir bizning yurish yagona eng kuchli ekanini tekshiradi. */
function uniqueBest(pos: Position, chosen: Move, depth: number, timeMs: number, margin: number): { ok: boolean; score: number } {
  const legal = legalMoves(pos);
  // Yagona qonuniy yurish — yagonalik avtomatik.
  if (legal.length === 1) {
    return { ok: same(legal[0], chosen), score: 0 };
  }
  const res = STRICT ? search(pos, { depth }) : search(pos, { depth, timeMs });
  if (!res.move || res.depth < 5 || !same(res.move, chosen)) return { ok: false, score: 0 };
  for (const alt of legal) {
    if (same(alt, chosen)) continue;
    const altRes = STRICT ? search(applyMove(pos, alt), { depth: 6 }) : search(applyMove(pos, alt), { depth: 6, timeMs: 120 });
    if (-altRes.score >= res.score - margin) return { ok: false, score: 0 };
  }
  return { ok: true, score: Math.round(res.score) };
}

function verify(c: Cand): { ok: true; puzzle: Puzzle } | { ok: false; why: string } {
  const L = c.line.length;
  const level = LEN_LEVEL[L];
  if (!level) return { ok: false, why: 'uzunlik' };
  let pos: Position;
  try {
    pos = parseFen(c.fen);
  } catch {
    return { ok: false, why: 'fen' };
  }
  const legal0 = legalMoves(pos);
  if (!legal0.length || legal0.some((m) => m.caps.length > 0)) return { ok: false, why: 'tinch emas' };

  const solverMoves: Move[] = [];
  const solverPositions: Position[] = [];
  const canonicalLine: string[] = [];
  let sac = 0;
  let our = 0;
  let maxOur = 0;
  let maxOpp = 0;
  let finalCaps = 0;
  let promoted = false;
  for (let i = 0; i < L; i += 1) {
    const move = legalMoves(pos).find((m) => moveNotation(m) === c.line[i]) ?? parseMove(pos, c.line[i]);
    if (!move) return { ok: false, why: `qonuniy emas #${i}` };
    canonicalLine.push(moveNotation(move));
    if (i % 2 === 0) {
      if (i === 0 && move.caps.length) return { ok: false, why: 'birinchi urish' };
      solverMoves.push(move);
      solverPositions.push(pos);
      our += move.caps.length;
      maxOur = Math.max(maxOur, move.caps.length);
      if (move.promoted) promoted = true;
      if (i === L - 1) finalCaps = move.caps.length;
    } else {
      sac += move.caps.length;
      maxOpp = Math.max(maxOpp, move.caps.length);
    }
    pos = applyMove(pos, move);
  }
  const minFinal = RELAX_FINAL ? 1 : 2;
  if (sac < 2 || maxOur < 2 || finalCaps < minFinal || our <= sac) return { ok: false, why: 'tuzilma' };

  const endLegal = legalMoves(pos);
  if (endLegal.some((m) => m.caps.length > 0)) return { ok: false, why: 'yakun urishda' };

  // Tez oldindan tekshiruv: barcha bizning yurishlar sayozroq qidiruvda ham
  // eng kuchli bo'lsin. Bu nomzodlarni to'liq chuqur tekshiruvdan oldin elakdan o'tkazadi.
  if (STRICT) {
    for (let k = 0; k < solverMoves.length; k += 1) {
      const posK = solverPositions[k];
      const legalK = legalMoves(posK);
      if (legalK.length <= 1) continue;
      const quick = search(posK, { depth: 8 });
      if (!quick.move || !same(quick.move, solverMoves[k])) return { ok: false, why: 'prefilter' };
    }
  }
  const mainDepth = level === 1 ? 10 : level === 2 ? 12 : 14;
  const mainTime = level === 1 ? 450 : level === 2 ? 900 : 1600;
  let checkPos = parseFen(c.fen);
  let bestScore = 0;
  for (let k = 0; k < solverMoves.length; k += 1) {
    const chosen = solverMoves[k];
    const r = uniqueBest(checkPos, chosen, mainDepth, mainTime, 100);
    if (!r.ok) return { ok: false, why: `yagona emas #${2 * k}` };
    bestScore = Math.max(bestScore, r.score);
    checkPos = applyMove(checkPos, chosen);
    if (2 * k + 1 < L) {
      const reply = legalMoves(checkPos).find((m) => moveNotation(m) === canonicalLine[2 * k + 1]);
      if (!reply) return { ok: false, why: 'davom xato' };
      checkPos = applyMove(checkPos, reply);
    }
  }
  if (endLegal.length) {
    const endRes = search(pos, { depth: 4, timeMs: 100 });
    if (endRes.score > -120) return { ok: false, why: 'yakun yutuq emas' };
  }

  const theme = promoted ? 'Damka va zanjirli zarb' : maxOpp >= 2 ? 'Zanjirli qurbonlik' : "Ko'p bosqichli qurbonlik";
  return {
    ok: true,
    puzzle: {
      id: 'd',
      fen: toFen(parseFen(c.fen)),
      best: canonicalLine[0],
      line: canonicalLine,
      level,
      theme,
      score: bestScore,
      ply: L,
      caps: maxOur,
      kind: 'combo',
      src: c.src,
    },
  };
}

async function main() {
  const [shardRaw, ofRaw] = (args.get('shard') ?? '0/1').split('/');
  const shard = Number(shardRaw) || 0;
  const of = Math.max(1, Number(ofRaw) || 1);
  const quotas = (args.get('quota') ?? '80/60/45').split('/').map((x) => Number(x) || 0);
  const cap = Number(args.get('cap') ?? '2500');

  const LIVE = path.join(TMP, args.get('out') ?? 'live');
  await fs.mkdir(LIVE, { recursive: true });
  const existing = new Set<string>();
  for (let i = 1; i <= 3; i += 1) {
    try {
      const list = JSON.parse(await fs.readFile(path.join(DATA, `puzzles-${i}.json`), 'utf8')) as Puzzle[];
      for (const p of list) existing.add(p.fen);
    } catch {
      /* ignore */
    }
  }
  // Avvalgi shardlarda allaqachon qabul qilingan pozitsiyalarni ham o'tkazib yuboramiz.
  for (const dirName of ['live', path.basename(LIVE)]) {
    const dir = path.join(TMP, dirName);
    let names: string[] = [];
    try {
      names = await fs.readdir(dir);
    } catch {
      continue;
    }
    for (const f of names) {
      if (!/^shard-\d+\.json$/.test(f)) continue;
      try {
        const list = JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')) as Puzzle[];
        for (const p of list) existing.add(p.fen);
      } catch {
        /* ignore */
      }
    }
  }

  const allFiles = (await fs.readdir(RAW)).filter((f) => f.endsWith('.pdn')).sort();
  const sized = await Promise.all(allFiles.map(async (f) => ({ f, size: (await fs.stat(path.join(RAW, f))).size })));
  const buckets: Array<{ size: number; files: string[] }> = Array.from({ length: of }, () => ({ size: 0, files: [] }));
  for (const { f, size } of sized.sort((a, b) => b.size - a.size)) {
    const target = buckets.reduce((a, b) => (a.size <= b.size ? a : b));
    target.files.push(f);
    target.size += size;
  }

  const byLevel: Record<number, Cand[]> = { 1: [], 2: [], 3: [] };
  const seen = new Set(existing);
  for (const file of buckets[shard].files) {
    let text = '';
    try {
      text = await fs.readFile(path.join(RAW, file), 'utf8');
    } catch {
      continue;
    }
    for (const game of splitGames(text)) {
      if (!(game.tags.GameType ?? '25').startsWith('25')) continue;
      let pos = gameStartPosition(game);
      const moves: Move[] = [];
      let ok = true;
      for (const token of game.moves) {
        const mv = legalMoves(pos).find((m) => moveNotation(m) === token) ?? parseMove(pos, token);
        if (!mv) {
          ok = false;
          break;
        }
        moves.push(mv);
        pos = applyMove(pos, mv);
      }
      if (!ok || moves.length < 12) continue;
      const positions = [gameStartPosition(game)];
      for (let i = 0; i < moves.length; i += 1) positions.push(applyMove(positions[i], moves[i]));
      for (let i = 0; i + 7 <= moves.length; i += 1) {
        const startPos = positions[i];
        const legal = legalMoves(startPos);
        if (!legal.length || legal.some((m) => m.caps.length > 0)) continue;
        if (moves[i].caps.length) continue;
        let sac = 0;
        let our = 0;
        let maxOur = 0;
        let maxOpp = 0;
        for (let j = i; j < moves.length && j - i < 19; j += 1) {
          const m = moves[j];
          const isSolver = (j - i) % 2 === 0;
          if (isSolver) {
            our += m.caps.length;
            maxOur = Math.max(maxOur, m.caps.length);
          } else {
            sac += m.caps.length;
            maxOpp = Math.max(maxOpp, m.caps.length);
          }
          const L = j - i + 1;
          const level = LEN_LEVEL[L];
          if (!isSolver || !level) continue;
          if (onlyLevels && !onlyLevels.has(level)) continue;
          if (sac < 2 || maxOur < 2 || our <= sac) continue;
          if (m.caps.length < (RELAX_FINAL ? 1 : 2)) continue;
          const endLegal = legalMoves(positions[j + 1]);
          if (!endLegal.length || endLegal.some((x) => x.caps.length > 0)) continue;
          const fen = toFen(startPos);
          if (seen.has(fen)) continue;
          seen.add(fen);
          // Keyingi bizning yurishlardagi tarmoqlanish soni (kichik bo'lsa — yagonalik osonroq).
          let branch = 0;
          for (let k = 1; 2 * k <= j - i; k += 1) {
            branch += Math.min(12, legalMoves(positions[i + 2 * k]).length);
          }
          byLevel[level].push({
            fen,
            line: moves.slice(i, j + 1).map(moveNotation),
            src: {
              w: game.tags.White ?? '?',
              b: game.tags.Black ?? '?',
              elo: Math.max(Number(game.tags.WhiteElo) || 0, Number(game.tags.BlackElo) || 0),
              date: game.tags.Date ?? '',
              event: game.tags.Event ?? '',
              site: game.tags.Site ?? '',
            },
            chainOpp: maxOpp >= 2 ? 1 : 0,
            branch,
            sac,
            our,
          });
        }
      }
    }
  }

  // Yaxshi nomzodlarni oldinga chiqaramiz: raqib zanjiri bor, tarmoqlanish kam, qurbonlik ko'p.
  const offset = Number(args.get('offset') ?? '0');
  for (const level of [1, 2, 3] as const) {
    byLevel[level].sort(
      (a, b) =>
        b.chainOpp - a.chainOpp ||
        a.branch - b.branch ||
        b.our - a.sac - (a.our - a.sac) ||
        b.our - a.our,
    );
    if (offset > 0) byLevel[level] = byLevel[level].slice(offset);
    if (byLevel[level].length > cap) byLevel[level].length = cap;
  }
  console.log(`shard ${shard}: candidates E${byLevel[1].length} M${byLevel[2].length} H${byLevel[3].length}`);

  const out: Puzzle[] = [];
  const skip: Record<string, number> = {};
  const bump = (why: string) => {
    skip[why] = (skip[why] ?? 0) + 1;
  };
  const started = Date.now();
  for (const level of [1, 2, 3] as const) {
    const list = byLevel[level];
    const quota = quotas[level - 1] ?? 0;
    let accepted = 0;
    for (let idx = 0; idx < list.length && accepted < quota; idx += 1) {
      const r = verify(list[idx]);
      if (idx > 0 && idx % 25 === 0) {
        const per = (Date.now() - started) / 1000 / (idx + 1);
        console.log(
          `shard ${shard} L${level}: ${accepted} qabul / ${idx + 1} urinish (${per.toFixed(2)}s/cand)`,
        );
      }
      if (!r.ok) {
        bump(`L${level}: ${r.why}`);
        continue;
      }
      accepted += 1;
      out.push(r.puzzle);
      if (out.length % 5 === 0) {
        await fs.writeFile(path.join(LIVE, `shard-${shard}.json`), JSON.stringify(out), 'utf8');
      }
    }
    console.log(`shard ${shard} L${level}: ${accepted} qabul (${list.length} nomzod)`);
  }
  await fs.writeFile(path.join(LIVE, `shard-${shard}.json`), JSON.stringify(out), 'utf8');
  console.log(`shard ${shard} done: ${out.length} qabul, ${((Date.now() - started) / 60000).toFixed(1)} min`);
  console.log('skip:', skip);
}

await main();
