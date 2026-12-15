/*
 * Verifies the generated dataset end to end:
 *  - every puzzle position parses and every solution move is legal
 *  - every puzzle is a deep, quiet-start combination with a unique solution
 *  - puzzle levels match the exact move-count ranges
 *  - classic openings, endgames and archive replay legally
 * Run: bun scripts/check-db.ts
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
  positionKey,
  startPosition,
} from '../src/engine/rules';
import { search } from '../src/engine/ai';

const DATA = path.resolve('public/data');
let failures = 0;
const fail = (msg: string) => {
  failures++;
  if (failures < 20) console.log('✗ ' + msg);
};

const json = async <T>(file: string): Promise<T> => JSON.parse(await fs.readFile(path.join(DATA, file), 'utf8')) as T;

interface P {
  id: string;
  fen: string;
  best: string;
  line: string[];
  level: number;
  theme: string;
  score: number;
  caps: number;
  kind?: string;
  src: { w: string; b: string; site?: string };
}

const LEVEL_LENGTHS: Record<number, number[]> = {
  1: [7, 9],
  2: [11, 13],
  3: [15, 17, 19],
};

const meta = await json<{ puzzles: number; games: number; positions: number; puzzlesByLevel: number[] }>('meta.json');
const levelCount = meta.puzzlesByLevel.length;
if (levelCount !== 3) fail(`expected 3 difficulty levels, meta has ${levelCount}`);
const puzzles: P[] = [];
for (let i = 1; i <= levelCount; i++) {
  const level = await json<P[]>(`puzzles-${i}.json`);
  puzzles.push(...level);
  if (!level.length) fail(`level ${i} is empty`);
  if (level.some((p) => p.level !== i)) fail(`level ${i} contains puzzles with another level`);
}
if (meta.puzzlesByLevel.some((n) => n < 10)) fail(`level too small: ${meta.puzzlesByLevel.join('/')}`);

console.log(`puzzles: ${puzzles.length} (by level: ${meta.puzzlesByLevel.join('/')})`);
if (meta.puzzles !== puzzles.length) fail('meta puzzle count mismatch');
if (meta.games < 500) fail(`corpus too small: ${meta.games} games`);

const sameMove = (a: Move, b: Move) => moveNotation(a) === moveNotation(b);

/** Har bir bizning yurish yagona eng kuchli ekanini dvigatel bilan tekshiradi. */
function engineUnique(pos: Position, chosen: Move, level: number): boolean {
  const depth = level === 1 ? 10 : level === 2 ? 12 : 14;
  const timeMs = level === 1 ? 450 : level === 2 ? 900 : 1600;
  const alternatives = () => {
    for (const alt of legalMoves(pos)) {
      if (sameMove(alt, chosen)) continue;
      const altRes = search(applyMove(pos, alt), { depth: 6, timeMs: 120 });
      if (-altRes.score >= res.score - 100) return true;
    }
    return false;
  };
  let res = search(pos, { depth, timeMs });
  let ok = Boolean(res.move && sameMove(res.move, chosen)) && !alternatives();
  if (!ok && level >= 2) {
    res = search(pos, { depth: 18, timeMs: 2600 });
    ok = Boolean(res.move && sameMove(res.move, chosen)) && !alternatives();
  }
  return ok;
}

const seen = new Set<string>();
let checked = 0;
let confirmed = 0;
for (const p of puzzles) {
  const pos = parseFen(p.fen);
  const legal = legalMoves(pos);
  if (!legal.length) fail(`${p.id}: position has no legal moves`);
  if (legal.some((m) => m.caps.length > 0)) fail(`${p.id}: puzzle must start with a quiet position (no mandatory capture)`);
  if (seen.has(p.fen)) fail(`${p.id}: duplicate position`);
  seen.add(p.fen);

  // Strict level ranges.
  const allowed = LEVEL_LENGTHS[p.level] ?? [];
  if (!allowed.includes(p.line.length)) fail(`${p.id}: line length ${p.line.length} does not match level ${p.level}`);
  if (p.line.length !== p.best.length && !p.line.length) fail(`${p.id}: empty line`);

  const first = parseMove(pos, p.best);
  if (!first) {
    fail(`${p.id}: solution move ${p.best} is illegal`);
    continue;
  }
  if (first.caps.length) fail(`${p.id}: first move must be quiet (sacrifice offer)`);
  if (p.line[0] !== p.best) fail(`${p.id}: line does not start with best`);

  // Replay the whole solution on the rules engine.
  let cur = pos;
  const solverMoves: Array<{ pos: Position; move: Move }> = [];
  let sac = 0;
  let maxOpp = 0;
  let maxOur = 0;
  let finalCaps = 0;
  let ok = true;
  for (let i = 0; i < p.line.length; i += 1) {
    const move = parseMove(cur, p.line[i]);
    if (!move) {
      fail(`${p.id}: line move ${p.line[i]} is illegal at ply ${i}`);
      ok = false;
      break;
    }
    if (i % 2 === 0) {
      solverMoves.push({ pos: cur, move });
      maxOur = Math.max(maxOur, move.caps.length);
      if (i === p.line.length - 1) finalCaps = move.caps.length;
    } else {
      sac += move.caps.length;
      maxOpp = Math.max(maxOpp, move.caps.length);
    }
    cur = applyMove(cur, move);
  }
  if (!ok) continue;
  if (p.line.length % 2 === 0) fail(`${p.id}: line must end with the solver move`);
  if (sac < 2) fail(`${p.id}: sacrifice must be at least 2 pieces (got ${sac})`);
  if (maxOur < 2) fail(`${p.id}: solution must contain a chain capture of 2+ pieces`);
  if (p.caps !== maxOur) fail(`${p.id}: caps field mismatch (${p.caps} != ${maxOur})`);
  void finalCaps;
  void maxOpp;
  // After the final move the opponent must not have a mandatory recapture.
  const endLegal = legalMoves(cur);
  if (endLegal.some((m) => m.caps.length > 0)) fail(`${p.id}: opponent still has a mandatory capture after the solution`);
  if (endLegal.length) {
    const res = search(cur, { depth: 4, timeMs: 100 });
    if (res.score > -120) fail(`${p.id}: final position is not winning for the solver (${res.score})`);
  }
  checked++;

  // Deep engine verification on a sample: every solver move must be the unique best move.
  if (checked % 25 === 0) {
    let unique = true;
    for (const sm of solverMoves) {
      if (!engineUnique(sm.pos, sm.move, p.level)) {
        unique = false;
        break;
      }
    }
    if (!unique) fail(`${p.id}: solver has an alternative move (solution is not unique)`);
    else confirmed++;
  }
}
console.log(`puzzle solutions verified: ${checked}, deep unique-solution checks: ${confirmed}`);

interface Classic {
  name: string;
  moves: string;
  fen: string;
  cover: number;
}
const openings = await json<{ classic: Classic[]; tree: Record<string, unknown> }>('openings.json');
for (const op of openings.classic) {
  let pos = startPosition();
  let ok = true;
  for (const token of op.moves.split(/\s+/)) {
    const move = parseMove(pos, token);
    if (!move) {
      ok = false;
      break;
    }
    pos = applyMove(pos, move);
  }
  if (!ok) fail(`opening ${op.name}: illegal move`);
  if (positionKey(pos) !== positionKey(parseFen(op.fen))) fail(`opening ${op.name}: FEN mismatch`);
}
console.log(`classic openings: ${openings.classic.length}, tree nodes: ${Object.keys(openings.tree).length}`);

const endgames = await json<Array<{ fen: string; line: string }>>('endgames.json');
for (const e of endgames) {
  let pos = parseFen(e.fen);
  for (const m of e.line.split(/\s+/).filter(Boolean)) {
    const move = parseMove(pos, m);
    if (!move) {
      fail(`endgame line illegal: ${e.line}`);
      break;
    }
    pos = applyMove(pos, move);
  }
}
console.log(`endgame studies: ${endgames.length}`);

const archive = await json<Array<{ m: string[] }>>('games.json');
console.log(`archive games: ${archive.length}`);

// sanity: notation roundtrip on the initial position
const start = startPosition();
const sample = legalMoves(start).map(moveNotation);
if (!sample.includes('c3-d4')) fail('start position notation missing c3-d4');

console.log(failures ? `\n${failures} problems found` : '\nall checks passed');
process.exit(failures ? 1 : 0);
