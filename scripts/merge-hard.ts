#!/usr/bin/env bun
/**
 * Qiyin kombinatsiyalar bazasini yig'adi:
 *   • eski baza (.tmp/base/puzzles-1..4.json);
 *   • yangi qazib olingan kombinatsiyalar (.tmp/hard/shard-*.json);
 *   • 64.damki.net kompozitsiyalari (public/data/composed.json).
 *
 * Hammasi qiyinlik bo'yicha saralanadi: qurbonlik soni, davom uzunligi,
 * urilgan toshlar va dvigatel bahosi. Jami 5200 ta masala, har daraja 1300 ta.
 * Kompozitsiyalar 4-darajaning boshida turadi.
 *
 * Ishga tushirish: `bun scripts/merge-hard.ts`
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  type Move,
  applyMove,
  legalMoves,
  moveNotation,
  parseFen,
  parseMove,
} from '../src/engine/rules';

const DATA = path.resolve('public', 'data');
const BASE = path.resolve('.tmp', 'base');
const HARD = path.resolve('.tmp', 'hard');
const TARGET = 5200;
const PER_LEVEL = 1300;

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

interface Stats {
  sac: number;
  len: number;
  maxCaps: number;
}

/** Yechim qonuniy ekanini tekshiradi va qurbonlik statistikasini qaytaradi. */
function verify(p: Puzzle): Stats | null {
  let pos;
  try {
    pos = parseFen(p.fen);
  } catch {
    return null;
  }
  let sac = 0;
  let maxCaps = 0;
  for (let i = 0; i < p.line.length; i += 1) {
    const token = p.line[i];
    const move: Move | undefined =
      legalMoves(pos).find((m) => moveNotation(m) === token) ?? parseMove(pos, token) ?? undefined;
    if (!move) return null;
    if (i % 2 === 1) sac += move.caps.length;
    else maxCaps = Math.max(maxCaps, move.caps.length);
    pos = applyMove(pos, move);
  }
  if (p.line[0] !== p.best) return null;
  return { sac, len: p.line.length, maxCaps };
}

function difficulty(p: Puzzle, st: Stats): number {
  const wipe = p.score >= 5000 ? 1 : 0;
  const composedBonus = p.src.site === '64.damki.net' ? 0 : 0;
  return (
    st.sac * 1000 +
    (st.len - 3) * 120 +
    Math.max(p.caps, st.maxCaps) * 80 +
    wipe * 400 +
    Math.min(1500, p.score) / 10 +
    composedBonus
  );
}

const readJson = async <T>(file: string): Promise<T> => JSON.parse(await fs.readFile(file, 'utf8')) as T;

// 1) seed: eski baza
const base: Puzzle[] = [];
for (let i = 1; i <= 4; i += 1) base.push(...(await readJson<Puzzle[]>(path.join(BASE, `puzzles-${i}.json`))));

// 2) yangi qazib olinganlar
const mined: Puzzle[] = [];
const hardFiles = (await fs.readdir(HARD).catch(() => [] as string[]))
  .filter((f) => /^shard-\d+\.json$/.test(f))
  .sort();
for (const f of hardFiles) mined.push(...(await readJson<Puzzle[]>(path.join(HARD, f))));

// 3) kompozitsiyalar
const composed = await readJson<Puzzle[]>(path.join(DATA, 'composed.json'));
const composedFens = new Set(composed.map((p) => p.fen));

const seen = new Set<string>();
const composedList: Array<{ p: Puzzle; st: Stats }> = [];
for (const p of composed) {
  if (seen.has(p.fen)) continue;
  const st = verify(p);
  if (!st) continue;
  seen.add(p.fen);
  composedList.push({ p: { ...p, kind: p.kind ?? 'composed', caps: st.maxCaps }, st });
}

const gameList: Array<{ p: Puzzle; st: Stats }> = [];
for (const p of [...base, ...mined]) {
  if (composedFens.has(p.fen)) continue;
  if (seen.has(p.fen)) continue;
  const st = verify(p);
  if (!st) continue;
  // 1 ta qurbonlikli masalalar qoldirilmaydi.
  if (p.src.site !== '64.damki.net' && st.sac < 2) continue;
  seen.add(p.fen);
  gameList.push({ p: { ...p, caps: p.kind ? st.maxCaps : p.caps }, st });
}

const dif = (x: { p: Puzzle; st: Stats }) => difficulty(x.p, x.st);
gameList.sort((a, b) => dif(b) - dif(a));
composedList.sort((a, b) => dif(b) - dif(a));

console.log(`manbalar: baza ${base.length}, yangi ${mined.length}, kompozitsiya ${composedList.length}, o'yin kombi ${gameList.length}`);

const levels: Puzzle[][] = [[], [], [], []];
const L4_CAP = Math.max(PER_LEVEL, composedList.length);
const fill4 = Math.max(0, L4_CAP - composedList.length);
levels[3] = [...composedList.map((x) => x.p), ...gameList.slice(0, fill4).map((x) => x.p)];
// 3, 2, 1-darajalar: qolgan o'yin kombinatsiyalaridan 1300 tadan
let cursor = fill4;
for (let lvl = 3; lvl >= 1; lvl -= 1) {
  levels[lvl - 1] = gameList.slice(cursor, cursor + PER_LEVEL).map((x) => x.p);
  cursor += PER_LEVEL;
}

let total = 0;
for (let lvl = 0; lvl < 4; lvl += 1) {
  const list = levels[lvl].map((p, i) => ({ ...p, level: lvl + 1, id: `p${lvl + 1}-${i + 1}` }));
  levels[lvl] = list;
  const sacs = list.map((p) => {
    let pos;
    try {
      pos = parseFen(p.fen);
    } catch {
      return 0;
    }
    let sac = 0;
    for (let i = 0; i < p.line.length; i += 1) {
      const m = legalMoves(pos).find((x) => moveNotation(x) === p.line[i]) ?? parseMove(pos, p.line[i]);
      if (!m) return 0;
      if (i % 2 === 1) sac += m.caps.length;
      pos = applyMove(pos, m);
    }
    return sac;
  });
  total += list.length;
  const kinds: Record<string, number> = {};
  for (const p of list) kinds[p.kind ?? 'game'] = (kinds[p.kind ?? 'game'] ?? 0) + 1;
  console.log(
    `L${lvl + 1}: ${list.length} | qurbonlik ${Math.min(...sacs)}..${Math.max(...sacs)} | max davom ${Math.max(0, ...list.map((p) => p.line.length))} | ${JSON.stringify(kinds)}`,
  );
  if (list.length !== PER_LEVEL && lvl < 3) console.log(`OGOHLANTIRISH: L${lvl + 1} to'liq emas`);
  await fs.writeFile(path.join(DATA, `puzzles-${lvl + 1}.json`), JSON.stringify(list), 'utf8');
}

const flat = levels.flat();
const tactics = flat
  .filter((p) => p.caps >= 3)
  .sort((a, b) => b.score - a.score)
  .slice(0, 96);
await fs.writeFile(path.join(DATA, 'tactics.json'), JSON.stringify(tactics), 'utf8');

const meta = await readJson<Record<string, unknown>>(path.join(DATA, 'meta.json'));
meta.generatedAt = new Date().toISOString();
meta.puzzles = total;
meta.puzzlesByLevel = levels.map((l) => l.length);
meta.source =
  'lidraughts.org open game exports + Plus600 tournament base (hard 2+ sacrifice combos) + 64.damki.net compositions';
await fs.writeFile(path.join(DATA, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
console.log(`jami: ${total} (${levels.map((l) => l.length).join('/')}) | taktika ${tactics.length}`);
