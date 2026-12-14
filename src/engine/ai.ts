/*
 * Alpha-beta (negamax) search for Russian checkers, used by the five bots,
 * by the evaluation bar, by the coach and by the offline puzzle verifier.
 */
import {
  type Color,
  type Move,
  type Position,
  BLACK,
  WHITE,
  colorOf,
  isKingPiece,
  kingOf,
  legalMoves,
  rankOf,
  fileOf,
} from './rules';

const MAN = 100;
const KING = 380;
const MATE = 1_000_000;

const PIECE_SLOTS = 5; // 0..4
const zobrist = new Uint32Array(PIECE_SLOTS * 64 + 1);
{
  let seed = 0x9e3779b9;
  const rnd = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return seed >>> 0;
  };
  for (let i = 0; i < zobrist.length; i++) zobrist[i] = rnd();
}
const turnKey = zobrist[PIECE_SLOTS * 64];

function hashBoard(board: Uint8Array, turn: Color): number {
  let h = turn === WHITE ? turnKey : 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (p) h ^= zobrist[p * 64 + sq];
  }
  return h >>> 0;
}

export function evaluate(pos: Position): number {
  return evaluateWhite(pos);
}

/** Empty squares a king controls along its four diagonals. */
function kingMobility(board: Uint8Array, sq: number): number {
  let squares = 0;
  for (const [df, dr] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ] as const) {
    let f = fileOf(sq) + df;
    let r = rankOf(sq) + dr;
    while (f >= 0 && f < 8 && r >= 0 && r < 8) {
      const target = r * 8 + f;
      if (board[target] !== 0) break;
      squares++;
      f += df;
      r += dr;
    }
  }
  return squares;
}

/** Long diagonals a1-h8 and h1-a8: the strongest roads for a flying king. */
function onLongDiagonal(sq: number): boolean {
  return fileOf(sq) === rankOf(sq) || fileOf(sq) + rankOf(sq) === 7;
}

/** Static evaluation in centipawns, positive = white is better. */
export function evaluateWhite(pos: Position): number {
  let white = 0;
  let black = 0;
  let pieces = 0;
  let whiteBack = 0;
  let blackBack = 0;
  const board = pos.board;
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (!p) continue;
    pieces++;
    const isWhite = colorOf(p) === WHITE;
    const rank = rankOf(sq);
    const file = fileOf(sq);
    if (isKingPiece(p)) {
      let v = KING;
      // Flying king: every open diagonal square is real space and control.
      v += kingMobility(board, sq) * 4;
      // The long diagonals are the main roads in Russian draughts.
      if (onLongDiagonal(sq)) v += 26;
      const centre = 3.5;
      const dist = Math.abs(file - centre) + Math.abs(rank - centre);
      v += Math.round((7 - dist) * 4);
      if (file === 0 || file === 7 || rank === 0 || rank === 7) v -= 22;
      if (isWhite) white += v;
      else black += v;
    } else {
      let v = MAN;
      const advance = isWhite ? rank : 7 - rank;
      v += advance * 8;
      if (advance >= 5) v += 22;
      if (advance === 6) v += 34; // one step from promotion
      if (file >= 2 && file <= 5) v += 7;
      if (file >= 3 && file <= 4) v += 4; // central files
      if (file === 0 || file === 7) v -= 8; // rim man has fewer moves
      if ((isWhite && rank === 0) || (!isWhite && rank === 7)) {
        v += 10; // back-row guard: stops an enemy king raid
        if (isWhite) whiteBack++;
        else blackBack++;
      }
      if (isWhite) white += v;
      else black += v;
    }
  }
  let score = white - black;
  // keeping both back-row guards is worth a little more than raw material
  score += (whiteBack - blackBack) * 5;
  // when ahead, trading pieces is good: squeeze the opponent
  const diff = white - black;
  if (diff > 120) score += Math.round((24 - pieces) * 5);
  else if (diff < -120) score -= Math.round((24 - pieces) * 5);
  // small tempo bonus: the side to move can improve its position first
  score += pos.turn === WHITE ? 6 : -6;
  return score;
}

interface TTEntry {
  depth: number;
  score: number;
  flag: 0 | 1 | 2; // exact, lower, upper
  move: Move | null;
  hash: number;
}

interface Undo {
  move: Move;
  piece: number;
  captured: number[];
}

function doMove(board: Uint8Array, move: Move): Undo {
  const piece = board[move.from];
  board[move.from] = 0;
  const captured: number[] = [];
  for (const c of move.caps) {
    captured.push(board[c]);
    board[c] = 0;
  }
  board[move.to] = move.promoted ? kingOf(colorOf(piece) as Color) : piece;
  return { move, piece, captured };
}

function undoMove(board: Uint8Array, undo: Undo) {
  board[undo.move.to] = 0;
  board[undo.move.from] = undo.piece;
  const { caps } = undo.move;
  for (let i = 0; i < caps.length; i++) board[caps[i]] = undo.captured[i];
}

export interface SearchOptions {
  depth?: number;
  timeMs?: number;
  /** 0 = perfect play, higher = pick weaker moves more often */
  weak?: number;
  random?: () => number;
}

export interface SearchResult {
  move: Move | null;
  /** score in centipawns from the mover's point of view */
  score: number;
  depth: number;
  nodes: number;
  pv: Move[];
}

function sameMove(a: Move, b: Move): boolean {
  return a.from === b.from && a.to === b.to && a.caps.length === b.caps.length;
}

function orderMoves(
  moves: Move[],
  ttMove: Move | null,
  killers: Array<Move | null> = [],
  history?: Int32Array,
): Move[] {
  const annotated = moves.map((m) => {
    let s = m.caps.length * 160 + (m.promoted ? 60 : 0);
    if (ttMove && sameMove(m, ttMove)) s += 5_000_000;
    else {
      if (killers[0] && sameMove(m, killers[0])) s += 40_000;
      else if (killers[1] && sameMove(m, killers[1])) s += 20_000;
      if (history) s += Math.min(15_000, history[m.from * 64 + m.to]);
    }
    return { m, s };
  });
  annotated.sort((a, b) => b.s - a.s);
  return annotated.map((a) => a.m);
}

class Searcher {
  pos: Position;
  nodes = 0;
  deadline = Infinity;
  tt = new Map<number, TTEntry>();
  stopped = false;
  startTime = 0;
  killers: Array<Array<Move | null>> = [];
  history = new Int32Array(64 * 64);

  constructor(pos: Position) {
    this.pos = pos;
  }

  private timeUp() {
    if (this.stopped) return true;
    if (this.nodes % 2048 === 0 && performance.now() > this.deadline) {
      this.stopped = true;
    }
    return this.stopped;
  }

  quiesce(turn: Color, alpha: number, beta: number, qdepth: number): number {
    this.nodes++;
    const pos = { board: this.pos.board, turn };
    const captures = legalMoves(pos);
    const hasCapture = captures.length > 0 && captures[0].caps.length > 0;
    if (!hasCapture) return evaluateWhite(pos) * turn;
    if (qdepth <= 0) return evaluateWhite(pos) * turn;
    if (this.timeUp()) return evaluateWhite(pos) * turn;
    let best = -Infinity;
    for (const m of orderMoves(captures, null)) {
      const u = doMove(this.pos.board, m);
      const score = -this.quiesce((-turn) as Color, -beta, -alpha, qdepth - 1);
      undoMove(this.pos.board, u);
      if (score > best) best = score;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return best;
  }

  negamax(turn: Color, depth: number, alpha: number, beta: number, ply: number): number {
    this.nodes++;
    if (this.timeUp()) return evaluateWhite({ board: this.pos.board, turn }) * turn;
    const pos = { board: this.pos.board, turn };
    const hash = hashBoard(this.pos.board, turn);
    const entry = this.tt.get(hash);
    if (entry && entry.depth >= depth) {
      if (entry.flag === 0) return entry.score;
      if (entry.flag === 1 && entry.score > alpha) alpha = entry.score;
      else if (entry.flag === 2 && entry.score < beta) beta = entry.score;
      if (alpha >= beta) return entry.score;
    }
    if (depth <= 0) return this.quiesce(turn, alpha, beta, 24);

    const moves = legalMoves(pos);
    if (!moves.length) return -MATE + ply;
    let bestScore = -Infinity;
    let bestMove: Move | null = null;
    const killers = this.killers[ply] ?? [];
    const ordered = orderMoves(moves, entry?.move ?? null, killers, this.history);
    const originalAlpha = alpha;
    for (const m of ordered) {
      const u = doMove(this.pos.board, m);
      let score: number;
      if (bestMove === null) {
        score = -this.negamax((-turn) as Color, depth - 1, -beta, -alpha, ply + 1);
      } else {
        score = -this.negamax((-turn) as Color, depth - 1, -alpha - 1, -alpha, ply + 1);
        if (score > alpha && score < beta) {
          score = -this.negamax((-turn) as Color, depth - 1, -beta, -alpha, ply + 1);
        }
      }
      undoMove(this.pos.board, u);
      if (this.stopped) break;
      if (score > bestScore) {
        bestScore = score;
        bestMove = m;
      }
      if (bestScore > alpha) alpha = bestScore;
      if (alpha >= beta) {
        const slot = this.killers[ply] ?? (this.killers[ply] = [null, null]);
        if (!slot[0] || !sameMove(slot[0], m)) {
          slot[1] = slot[0];
          slot[0] = m;
        }
        if (!m.caps.length) this.history[m.from * 64 + m.to] += depth * depth;
        break;
      }
    }
    if (bestMove && !this.stopped) {
      const flag: 0 | 1 | 2 = bestScore <= originalAlpha ? 2 : bestScore >= beta ? 1 : 0;
      // A hard cap keeps the table small in long browser searches.
      if (this.tt.size > 400_000) this.tt.clear();
      this.tt.set(hash, { depth, score: bestScore, flag, move: bestMove, hash });
    }
    return bestScore === -Infinity ? evaluateWhite(pos) * turn : bestScore;
  }
}

function extractPv(board: Uint8Array, turn: Color, first: Move | null, tt: Map<number, TTEntry>, limit = 8): Move[] {
  const pv: Move[] = [];
  let current = first;
  const work = new Uint8Array(board);
  let side = turn;
  const visited = new Set<number>();
  while (current && pv.length < limit) {
    pv.push(current);
    doMove(work, current);
    side = (-side) as Color;
    const hash = hashBoard(work, side);
    if (visited.has(hash)) break;
    visited.add(hash);
    const entry = tt.get(hash);
    current = entry?.move ?? null;
    if (current) {
      const legal = legalMoves({ board: work, turn: side });
      const ok = legal.some((m) => m.from === current!.from && m.to === current!.to && m.path.length === current!.path.length);
      if (!ok) break;
    }
  }
  return pv;
}

export function search(pos: Position, options: SearchOptions = {}): SearchResult {
  const searcher = new Searcher({ board: new Uint8Array(pos.board), turn: pos.turn });
  const maxDepth = Math.max(1, options.depth ?? 6);
  const start = performance.now();
  searcher.startTime = start;
  searcher.deadline = options.timeMs ? start + options.timeMs : Infinity;

  const rootMoves = legalMoves(pos);
  if (!rootMoves.length) return { move: null, score: -MATE, depth: 0, nodes: 0, pv: [] };

  let bestMove: Move | null = null;
  let bestScore = -Infinity;
  let completedDepth = 0;

  for (let depth = 1; depth <= maxDepth; depth++) {
    let alpha = -Infinity;
    const beta = Infinity;
    let localBest: Move | null = null;
    let localScore = -Infinity;
    const ordered = orderMoves(rootMoves, bestMove);
    for (const m of ordered) {
      const u = doMove(searcher.pos.board, m);
      const score = -searcher.negamax((-pos.turn) as Color, depth - 1, -beta, -alpha, 1);
      undoMove(searcher.pos.board, u);
      if (searcher.stopped) break;
      if (score > localScore) {
        localScore = score;
        localBest = m;
      }
      if (localScore > alpha) alpha = localScore;
    }
    if (searcher.stopped && localBest === null) break;
    if (localBest) {
      bestMove = localBest;
      bestScore = localScore;
      completedDepth = depth;
    }
    if (searcher.stopped) break;
    if (Math.abs(bestScore) > MATE - 100) break;
    if (options.timeMs && performance.now() - start > options.timeMs * 0.85) break;
  }

  // Weak levels: sometimes pick a worse (but still legal) move.
  if (options.weak && options.weak > 0 && bestMove) {
    const rnd = options.random ?? Math.random;
    if (rnd() < options.weak) {
      const scored: Array<{ m: Move; s: number }> = [];
      const ordered = orderMoves(rootMoves, bestMove);
      for (const m of ordered.slice(0, 6)) {
        const u = doMove(searcher.pos.board, m);
        const s = -searcher.negamax((-pos.turn) as Color, 1, -Infinity, Infinity, 1);
        undoMove(searcher.pos.board, u);
        scored.push({ m, s });
      }
      scored.sort((a, b) => b.s - a.s);
      const pick = scored[Math.min(scored.length - 1, Math.floor(rnd() * scored.length))];
      if (pick) bestMove = pick.m;
    }
  }

  const pv = extractPv(pos.board, pos.turn, bestMove, searcher.tt);
  return {
    move: bestMove,
    score: bestScore,
    depth: completedDepth,
    nodes: searcher.nodes,
    pv: pv.length ? pv : bestMove ? [bestMove] : [],
  };
}

export const LEVELS = [
  { id: 1, name: 'Boshlang‘ich', depth: 4, weak: 0.55, timeMs: 300, minMs: 400 },
  { id: 2, name: 'Havaskor', depth: 8, weak: 0.22, timeMs: 900, minMs: 500 },
  { id: 3, name: 'Kuchli', depth: 24, weak: 0, timeMs: 4500, minMs: 800 },
  { id: 4, name: 'Professional', depth: 30, weak: 0, timeMs: 7000, minMs: 900 },
  { id: 5, name: 'Grossmeyster', depth: 34, weak: 0, timeMs: 12000, minMs: 1000 },
] as const;

export { MATE, MAN, KING };
