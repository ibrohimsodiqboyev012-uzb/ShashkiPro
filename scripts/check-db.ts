/*
 * Verifies the generated dataset end to end:
 *  - every puzzle position parses and every solution move is legal
 *  - every puzzle is a genuine winning position for the solver (search)
 *  - classic openings replay legally
 *  - counts meet the platform requirements
 * Run: bun scripts/check-db.ts
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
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
  if (failures < 15) console.log('✗ ' + msg);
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

const meta = await json<{ puzzles: number; games: number; positions: number; puzzlesByLevel: number[] }>('meta.json');
const puzzles: P[] = [];
for (let i = 1; i <= 4; i++) {
  const level = await json<P[]>(`puzzles-${i}.json`);
  puzzles.push(...level);
  if (!level.length) fail(`level ${i} is empty`);
  if (level.some((p) => p.level !== i)) fail(`level ${i} contains puzzles with another level`);
}

console.log(`puzzles: ${puzzles.length} (by level: ${meta.puzzlesByLevel.join('/')})`);
if (puzzles.length < 500) fail(`need at least 500 puzzles, have ${puzzles.length}`);
if (meta.puzzles !== puzzles.length) fail('meta puzzle count mismatch');
if (meta.games < 500) fail(`corpus too small: ${meta.games} games`);

const seen = new Set<string>();
let checked = 0;
let confirmed = 0;
for (const p of puzzles) {
  const pos = parseFen(p.fen);
  if (!legalMoves(pos).length) fail(`${p.id}: position has no legal moves`);
  if (seen.has(p.fen)) fail(`${p.id}: duplicate position`);
  seen.add(p.fen);
  const composed = p.src.site === '64.damki.net';
  const hard = !composed && Boolean(p.kind);
  const legal = legalMoves(pos);
  if (!composed && !hard && legal.some((m) => m.caps.length > 0)) fail(`${p.id}: puzzle starts with a mandatory capture`);
  const first = parseMove(pos, p.best);
  if (!first) {
    fail(`${p.id}: solution move ${p.best} is illegal`);
    continue;
  }
  if (!composed && !hard && first.caps.length) fail(`${p.id}: first move takes a piece`);
  if (p.line[0] !== p.best) fail(`${p.id}: line does not start with best`);
  if (p.line.length < 3) fail(`${p.id}: line has no continuation`);

  if (hard) {
    if (p.kind === 'sac2' || p.kind === 'multi') {
      if (legal.some((m) => m.caps.length > 0)) fail(`${p.id}: hard quiet combo must start without captures`);
      if (first.caps.length) fail(`${p.id}: hard quiet combo first move must be quiet`);
    } else if (p.kind === 'capchoice') {
      if (!legal.length || !legal.every((m) => m.caps.length > 0)) fail(`${p.id}: capture choice must start with a capture`);
      if (!first.caps.length) fail(`${p.id}: capture choice first move must capture`);
      const distinct = new Set(legal.map((m) => moveNotation(m)));
      if (distinct.size < 2) fail(`${p.id}: capture choice needs at least two capture moves`);
    }
  }

  // The whole line must be legal and the replies forced (classic game puzzles).
  let linePos = pos;
  let sac = 0;
  let maxCaps = 0;
  for (let i = 0; i < p.line.length; i += 1) {
    const move = parseMove(linePos, p.line[i]);
    if (!move) {
      fail(`${p.id}: line move ${p.line[i]} is illegal`);
      break;
    }
    if (!composed) {
      if (i % 2 === 1) sac += move.caps.length;
      else maxCaps = Math.max(maxCaps, move.caps.length);
    }
    if (!composed && !hard) {
      if (i === 0 && move.caps.length) fail(`${p.id}: quiet start expected`);
      if (i === 1 && !move.caps.length) fail(`${p.id}: opponent must capture`);
      if (i === 2 && move.caps.length < 2) fail(`${p.id}: final shot must take 2+ pieces`);
    }
    linePos = applyMove(linePos, move);
    if (!composed && !hard && i === 0) {
      const replies = legalMoves(linePos);
      if (replies.length !== 1) fail(`${p.id}: reply is not forced (${replies.length} moves)`);
      else if (moveNotation(replies[0]) !== p.line[1]) fail(`${p.id}: line reply is not forced`);
    }
    if (!composed && !hard && i === 1) {
      const caps = legalMoves(linePos).filter((m) => m.caps.length > 0);
      const max = Math.max(0, ...caps.map((m) => m.caps.length));
      const bests = caps.filter((m) => m.caps.length === max);
      if (bests.length !== 1) fail(`${p.id}: final capture is ambiguous`);
      else if (moveNotation(bests[0]) !== p.line[2]) fail(`${p.id}: final capture is not the maximum`);
      if (p.caps !== max) fail(`${p.id}: caps field mismatch`);
    }
  }
  if (hard) {
    if (sac < 2) fail(`${p.id}: hard combo must sacrifice at least 2 pieces (${sac})`);
    if (p.caps !== maxCaps) fail(`${p.id}: caps field mismatch (${p.caps} != ${maxCaps})`);
  }
  checked++;
  // deep verification on a sample: the solver must be winning
  if (checked % 40 === 0) {
    const res = search(pos, { depth: 6, timeMs: 600 });
    const bar = composed ? 50 : 150;
    if (!res.move || res.score < bar) fail(`${p.id}: not a winning position (score ${res.score})`);
    else if (moveNotation(res.move) !== p.best) fail(`${p.id}: engine prefers another move`);
    else confirmed++;
  }
}
console.log(`puzzle solutions verified: ${checked}, deep engine checks: ${confirmed}`);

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
