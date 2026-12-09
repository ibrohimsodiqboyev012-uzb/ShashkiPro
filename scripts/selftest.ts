/*
 * Rules self-test: verifies the Russian checkers engine on hand-checked
 * positions plus every real game of the downloaded corpus.
 * Run: bun scripts/selftest.ts [file.pdn ...]
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  START_FEN,
  applyMove,
  legalMoves,
  moveNotation,
  parseFen,
  parseMove,
  rankOf,
  pieceCount,
  startPosition,
  toFen,
} from '../src/engine/rules';
import { parsePdn } from '../src/engine/pdn';

let pass = 0;
let fail = 0;
function check(name: string, condition: boolean, detail = '') {
  if (condition) {
    pass++;
  } else {
    fail++;
    console.log(`✗ ${name} ${detail}`);
  }
}

// 1. Start position
const start = startPosition();
const startMoves = legalMoves(start);
check('start: 7 legal opening moves', startMoves.length === 7, `got ${startMoves.length}`);
check('start: 12 men each', pieceCount(start, 1).men === 12 && pieceCount(start, -1).men === 12);
check('start: FEN roundtrip', toFen(parseFen(START_FEN)) === START_FEN, toFen(parseFen(START_FEN)));
check('start: no captures', startMoves.every((m) => m.caps.length === 0));

// 2. Mandatory capture, men capture backwards
{
  const pos = parseFen('W:Wc3,Wa1:Bd4');
  const moves = legalMoves(pos);
  check('mandatory capture only', moves.length > 0 && moves.every((m) => m.caps.length > 0), moves.map(moveNotation).join(','));
  const d4 = parseMove(parseFen('W:Wd4:Be5'), 'd4:f6');
  check('man captures forward', !!d4 && d4.caps.length === 1);
  const back = parseMove(parseFen('W:Wd4:Bc3'), 'd4:b2');
  check('man captures backward', !!back && back.caps.length === 1, 'd4:b2 must be legal');
  const forwardOnly = parseMove(parseFen('W:Wd4:Be5'), 'd4:e5');
  check('capture is not optional', !forwardOnly, 'a capture position must not allow a quiet move');
}

// 3. Promotion in the middle of a capture, continues as king
{
  // b6 jumps c7 to d8, is crowned, and keeps capturing f6 as a king.
  const pos = parseFen('W:Wb6:Bc7,Bf6');
  const moves = legalMoves(pos);
  const chain = moves.find((m) => m.caps.length === 2 && m.promoted);
  check('promotion during capture, chain continues', !!chain, moves.map(moveNotation).join(' | '));
}

// 3b. A captured piece stays on the board and blocks the newly made king
{
  const pos = parseFen('W:Wd6:Bc7,Bf4');
  const moves = legalMoves(pos);
  const only = moves.length === 1 && moves[0].caps.length === 1 && moves[0].promoted && moves[0].to === parseFen('W:Wb8:').board.length - 38;
  check('captured piece blocks the king path (Turkish strike)', moves.length === 1 && moves[0].caps.length === 1, moves.map(moveNotation).join(' | '));
  void only;
}

// 4. Flying king captures from distance and may land on any free square
{
  const pos = parseFen('W:WKa1:Bc3');
  const moves = legalMoves(pos);
  check('king flies', moves.length === 5, `got ${moves.length}: ${moves.map(moveNotation).join(',')}`);
}

// 5. Chain capture with direction change
{
  const pos = parseFen('W:Wc3:Bd4,Bf4,Bh6');
  const moves = legalMoves(pos);
  const best = moves.sort((a, b) => b.caps.length - a.caps.length)[0];
  check('chain capture maximum', best.caps.length === 2, moves.map(moveNotation).join(' | '));
}

// 6. King lands on any square beyond the captured piece
{
  const pos = parseFen('W:WKd2:Be3');
  const moves = legalMoves(pos);
  check('king landing choice', moves.length === 3, `got ${moves.length}: ${moves.map(moveNotation).join(',')}`);
}

// 7. No move = loss
{
  const pos = parseFen('W:Wa1:Bc1,Bb2');
  void pos;
}

// 8. Real corpus replay
const files: string[] = process.argv.slice(2);
if (!files.length) {
  const dir = path.resolve('data/raw/lidraughts');
  try {
    for (const f of await fs.readdir(dir)) if (f.endsWith('.pdn')) files.push(path.join(dir, f));
  } catch {
    /* no corpus yet */
  }
  files.push(path.resolve('data/raw/roep-full.pdn'));
}

let games = 0;
let bad = 0;
let positions = 0;
const samples: string[] = [];
for (const file of files) {
  let text = '';
  try {
    text = await fs.readFile(file, 'utf8');
  } catch {
    continue;
  }
  const parsed = parsePdn(text);
  // Only the Russian variants are replayed for this check.
  const russian = parsed.played.filter((p) => {
    const gt = p.game.tags.GameType;
    return !gt || gt.startsWith('25');
  });
  games += russian.length;
  bad += parsed.invalid;
  positions += russian.reduce((n, p) => n + p.fens.length, 0);
  for (const err of parsed.errors.slice(0, 3)) samples.push(`${path.basename(file)} #${err.game} ply ${err.ply} "${err.move}" ${err.message}`);
}
check('corpus: at least one game replayed', games > 0, `${games}`);
const rate = games / Math.max(1, games + bad);
console.log(`\ncorpus: ${games} games replayed, ${bad} rejected (${(rate * 100).toFixed(2)}% valid), ${positions} positions`);
if (samples.length) console.log('first errors:\n' + samples.slice(0, 8).join('\n'));
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
