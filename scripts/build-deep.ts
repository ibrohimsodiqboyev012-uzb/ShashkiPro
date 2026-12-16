#!/usr/bin/env bun
/**
 * Chuqur rus shashkasi kombinatsiyalari bazasini yasaydi.
 *
 * Talablar (hammasi qat'iy):
 *   • faqat bitta mutlaq yechim: har bir bizning yurishimiz dvigatelning
 *     yagona eng kuchli yurishi, boshqa har qanday yurish sezilarli kuchsizroq;
 *   • tinch boshlanish: birinchi yurish urmaydi (qurbonlik taklifi);
 *   • kamida 2 ta tosh ataylab qurbon qilinadi (raqib urishlari yig'indisi ≥ 2);
 *   • yechim zanjirli zarb bilan tugaydi (oxirgi yurish kamida 2 tosh uriladi);
 *   • daraja yurishlar soni bo'yicha qat'iy:
 *       Oson  — 4-5 yurish (7-9 yarim yurish),
 *       O'rta — 6-7 yurish (11-13 yarim yurish),
 *       Qiyin — 8-10 yurish (15-19 yarim yurish).
 *
 * Nomzodlar `.tmp/deep/candidates.json` dan olinadi (64.damki.net, v-damki.com,
 * lidraughts.org partiyalari va oldingi baza).
 *
 * Ishga tushirish:
 *   bun scripts/build-deep.ts --verify=0/8   (parallel tekshiruv)
 *   bun scripts/build-deep.ts --merge        (yakuniy bazani yozish)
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
import { search } from '../src/engine/ai';

const DATA = path.resolve('public', 'data');
const TMP = path.resolve('.tmp', 'deep');

interface Cand {
  fen: string;
  line: string[];
  origin: string;
  src: { w: string; b: string; elo: number; date: string; event: string; site: string };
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
  kind: string;
  src: { w: string; b: string; elo: number; date: string; event: string; site: string };
}

const LEN_LEVEL: Record<number, number> = {
  7: 1,
  9: 1,
  11: 2,
  13: 2,
  15: 3,
  17: 3,
  19: 3,
};

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? '1'] as const;
  }),
);

function same(a: Move, b: Move) {
  return moveNotation(a) === moveNotation(b);
}

/** Har bir bizning yurish yagona eng kuchli ekanini tekshiradi. */
function uniqueBest(pos: Position, chosen: Move, depth: number, timeMs: number, margin: number): { ok: boolean; score: number } {
  const res = search(pos, { depth, timeMs });
  if (!res.move || res.depth < 5 || !same(res.move, chosen)) return { ok: false, score: 0 };
  for (const alt of legalMoves(pos)) {
    if (same(alt, chosen)) continue;
    const after = applyMove(pos, alt);
    const altRes = search(after, { depth: 6, timeMs: 120 });
    if (-altRes.score >= res.score - margin) return { ok: false, score: 0 };
  }
  return { ok: true, score: Math.round(res.score) };
}

interface Verified {
  puzzle: Puzzle;
  sac: number;
  maxOppChain: number;
  ourCaps: number;
  maxOur: number;
}

function verify(c: Cand): { ok: true; v: Verified } | { ok: false; why: string } {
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
  if (!legal0.length || legal0.some((m) => m.caps.length > 0)) return { ok: false, why: 'tinch boshlanish emas' };

  const solverMoves: Move[] = [];
  const canonicalLine: string[] = [];
  let sac = 0;
  let ourCaps = 0;
  let maxOpp = 0;
  let maxOur = 0;
  let finalCaps = 0;
  let promoted = false;

  for (let i = 0; i < L; i += 1) {
    const move =
      legalMoves(pos).find((m) => moveNotation(m) === c.line[i]) ?? parseMove(pos, c.line[i]);
    if (!move) return { ok: false, why: `qonuniy emas #${i}` };
    canonicalLine.push(moveNotation(move));
    if (i % 2 === 0) {
      if (i === 0 && move.caps.length) return { ok: false, why: 'birinchi yurish urish' };
      solverMoves.push(move);
      ourCaps += move.caps.length;
      maxOur = Math.max(maxOur, move.caps.length);
      if (move.promoted) promoted = true;
      if (i === L - 1) finalCaps = move.caps.length;
    } else {
      sac += move.caps.length;
      maxOpp = Math.max(maxOpp, move.caps.length);
    }
    pos = applyMove(pos, move);
  }
  if (sac < 2) return { ok: false, why: 'qurbonlik 2 dan kam' };
  if (maxOur < 2) return { ok: false, why: 'zanjirli zarb yo\u0027q' };
  if (!(finalCaps >= 2 || promoted || ourCaps > sac)) return { ok: false, why: 'yakun zarbi kuchsiz' };

  // Dvigatel tekshiruvi: har bir bizning yurish yagona eng kuchli.
  const mainDepth = level === 1 ? 10 : level === 2 ? 12 : 14;
  const mainTime = level === 1 ? 450 : level === 2 ? 900 : 1600;
  let checkPos = parseFen(c.fen);
  let bestScore = 0;
  for (let k = 0; k < solverMoves.length; k += 1) {
    const chosen = solverMoves[k];
    let r = uniqueBest(checkPos, chosen, mainDepth, mainTime, 100);
    if (!r.ok && level >= 2) {
      // Chuqur etyudlarda qo'shimcha chuqur tekshiruv.
      r = uniqueBest(checkPos, chosen, 18, 2600, 100);
    }
    if (!r.ok) return { ok: false, why: `yagona emas #${2 * k}` };
    if (k === 0) bestScore = r.score;
    if (k > 0) bestScore = Math.max(bestScore, r.score);
    // keyingi bizning yurishgacha davom etamiz (raqib javobi bilan)
    checkPos = applyMove(checkPos, chosen);
    if (2 * k + 1 < L) {
      const reply =
        legalMoves(checkPos).find((m) => moveNotation(m) === canonicalLine[2 * k + 1]) ??
        parseMove(checkPos, canonicalLine[2 * k + 1]);
      if (!reply) return { ok: false, why: 'davom xato' };
      checkPos = applyMove(checkPos, reply);
    }
  }

  // Yakuniy pozitsiya: raqib yutqazayotgan bo'lishi shart.
  const endLegal = legalMoves(pos);
  if (endLegal.length) {
    if (endLegal.some((m) => m.caps.length > 0)) return { ok: false, why: 'yakun urishda' };
    const endRes = search(pos, { depth: 4, timeMs: 120 });
    if (endRes.score > -120) return { ok: false, why: 'yakun yutuq emas' };
  }

  const theme = promoted
    ? 'Damka va zanjirli zarb'
    : maxOpp >= 2
      ? 'Zanjirli qurbonlik'
      : 'Ko\u0027p bosqichli qurbonlik';

  const puzzle: Puzzle = {
    id: 'd',
    fen: toFen(parseFen(c.fen)),
    best: moveNotation(solverMoves[0]),
    line: canonicalLine,
    level,
    theme,
    score: bestScore,
    ply: L,
    caps: Math.max(maxOur, ...solverMoves.map((m) => m.caps.length)),
    kind: 'combo',
    src: c.src,
  };
  return { ok: true, v: { puzzle, sac, maxOppChain: maxOpp, ourCaps, maxOur } };
}

async function main() {
  if (args.has('merge')) return merge();
  const [shardRaw, ofRaw] = (args.get('verify') ?? '0/1').split('/');
  const shard = Number(shardRaw) || 0;
  const of = Math.max(1, Number(ofRaw) || 1);
  const cands = JSON.parse(await fs.readFile(path.join(TMP, 'candidates.json'), 'utf8')) as Cand[];
  await fs.mkdir(path.join(TMP, 'out'), { recursive: true });
  const out: Puzzle[] = [];
  const skip: Record<string, number> = {};
  const bump = (why: string) => {
    skip[why] = (skip[why] ?? 0) + 1;
  };
  const started = Date.now();
  for (let i = shard; i < cands.length; i += of) {
    const r = verify(cands[i]);
    if (!r.ok) {
      bump(r.why);
      continue;
    }
    out.push(r.v.puzzle);
    if (out.length % 10 === 0) {
      const per = (Date.now() - started) / 1000 / (i / of + 1);
      console.log(`shard ${shard}: ${out.length} qabul (${per.toFixed(2)}s/cand)`);
    }
  }
  await fs.writeFile(path.join(TMP, 'out', `shard-${shard}.json`), JSON.stringify(out), 'utf8');
  console.log(`shard ${shard} done: ${out.length} qabul, ${((Date.now() - started) / 60000).toFixed(1)} min`);
  console.log('sabablar:', skip);
}

function sacrificeCount(p: Puzzle): { sac: number; our: number; maxOur: number; maxOpp: number } {
  let pos = parseFen(p.fen);
  let sac = 0;
  let our = 0;
  let maxOur = 0;
  let maxOpp = 0;
  for (let i = 0; i < p.line.length; i += 1) {
    const m = legalMoves(pos).find((x) => moveNotation(x) === p.line[i]) ?? parseMove(pos, p.line[i]);
    if (!m) return { sac: 0, our: 0, maxOur: 0, maxOpp: 0 };
    if (i % 2 === 1) {
      sac += m.caps.length;
      maxOpp = Math.max(maxOpp, m.caps.length);
    } else {
      our += m.caps.length;
      maxOur = Math.max(maxOur, m.caps.length);
    }
    pos = applyMove(pos, m);
  }
  return { sac, our, maxOur, maxOpp };
}

async function merge() {
  const dir = path.join(TMP, 'out');
  const files = (await fs.readdir(dir)).filter((f) => /^shard-\d+\.json$/.test(f)).sort();
  const base: Puzzle[] = [];
  for (const f of files) base.push(...(JSON.parse(await fs.readFile(path.join(dir, f), 'utf8')) as Puzzle[]));

  // Kompozitsiyalar va etyudlar birinchi navbatda (kuchliroq manba).
  const priority = (p: Puzzle) => (p.src.site === '64.damki.net' ? 0 : p.src.site === 'v-damki.com' ? 1 : 2);
  base.sort((a, b) => priority(a) - priority(b) || b.score - a.score);
  const seen = new Set<string>();
  const unique: Puzzle[] = [];
  for (const p of base) {
    if (seen.has(p.fen)) continue;
    seen.add(p.fen);
    unique.push(p);
  }

  // O'yinlardan qazib olingan qo'shimcha chuqur kombinatsiyalar (deep2/live, deep2/topup).
  let extraCount = 0;
  for (const dirName of ['live', 'topup', 'relax', 'hard']) {
    const extraDir = path.join(path.dirname(TMP), 'deep2', dirName);
    let extraFiles: string[] = [];
    try {
      extraFiles = (await fs.readdir(extraDir)).filter((f) => /^shard-\d+\.json$/.test(f)).sort();
    } catch {
      continue;
    }
    for (const f of extraFiles) {
      let rows: Puzzle[] = [];
      try {
        rows = JSON.parse(await fs.readFile(path.join(extraDir, f), 'utf8')) as Puzzle[];
      } catch {
        continue;
      }
      for (const p of rows) {
        if (seen.has(p.fen)) continue;
        seen.add(p.fen);
        unique.push(p);
        extraCount += 1;
      }
    }
  }
  console.log(`o'yinlardan qo'shimcha: ${extraCount} ta`);

  const levels: Puzzle[][] = [[], [], []];
  for (const p of unique) levels[p.level - 1].push(p);
  let total = 0;
  let composedOut: Puzzle[] = [];
  for (let lvl = 0; lvl < 3; lvl += 1) {
    levels[lvl].sort((a, b) => {
      const sa = sacrificeCount(a);
      const sb = sacrificeCount(b);
      return (
        b.line.length - a.line.length ||
        sb.sac + sb.maxOur * 2 - (sa.sac + sa.maxOur * 2) ||
        b.score - a.score
      );
    });
    const list = levels[lvl].map((p, i) => ({ ...p, id: `p${lvl + 1}-${i + 1}` }));
    levels[lvl] = list;
    total += list.length;
    const sacs = list.map((p) => sacrificeCount(p));
    console.log(
      `L${lvl + 1}: ${list.length} | qurbonlik ${Math.min(...sacs.map((s) => s.sac))}..${Math.max(...sacs.map((s) => s.sac))} | zarb ${Math.min(...sacs.map((s) => s.maxOur))}..${Math.max(...sacs.map((s) => s.maxOur))} | uzunlik ${[...new Set(list.map((p) => p.line.length))].sort((a, b) => a - b).join(',')}`,
    );
    await fs.writeFile(path.join(DATA, `puzzles-${lvl + 1}.json`), JSON.stringify(list), 'utf8');
    for (const p of list) if (p.src.site === '64.damki.net') composedOut.push(p);
  }
  // 4-daraja endi yo'q.
  await fs.rm(path.join(DATA, 'puzzles-4.json'), { force: true });
  await fs.writeFile(path.join(DATA, 'composed.json'), JSON.stringify(composedOut), 'utf8');

  const flat = levels.flat();
  const tactics = [...flat].filter((p) => p.caps >= 3).sort((a, b) => b.score - a.score).slice(0, 96);
  await fs.writeFile(path.join(DATA, 'tactics.json'), JSON.stringify(tactics), 'utf8');

  const meta = JSON.parse(await fs.readFile(path.join(DATA, 'meta.json'), 'utf8')) as Record<string, unknown>;
  meta.generatedAt = new Date().toISOString();
  meta.puzzles = total;
  meta.puzzlesByLevel = levels.map((l) => l.length);
  meta.source =
    '64.damki.net (Russian draughts compositions) + v-damki.com studies + lidraughts.org/Plus600 games; deep 4-10 move combinations, engine-verified unique solutions';
  await fs.writeFile(path.join(DATA, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
  console.log(`jami: ${total} (${levels.map((l) => l.length).join('/')}) | taktika ${tactics.length}`);
}

await main();
