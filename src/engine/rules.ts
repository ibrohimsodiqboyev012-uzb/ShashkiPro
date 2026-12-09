/*
 * Russian checkers (шашки) rules engine.
 * 8x8 board, 12 men each, men move one square forward but capture forward and
 * backward, kings fly, captures are mandatory, chains continue in any
 * direction, and a man that lands on the promotion square becomes a king
 * immediately - even in the middle of a capture - and keeps capturing as one.
 */

export type Color = 1 | -1;
export const WHITE: Color = 1;
export const BLACK: Color = -1;

export const EMPTY = 0;
export const W_MAN = 1;
export const W_KING = 2;
export const B_MAN = 3;
export const B_KING = 4;

export type Board = Uint8Array; // 64 cells, index = rank * 8 + file (rank 0 = "1")

export interface Position {
  board: Board;
  turn: Color;
}

export interface Move {
  from: number;
  to: number;
  /** origin followed by every landing square of the chain */
  path: number[];
  /** squares of the captured pieces */
  caps: number[];
  /** true when the piece is a king after the move */
  promoted: boolean;
}

export const fileOf = (sq: number) => sq & 7;
export const rankOf = (sq: number) => sq >> 3;
export const sqIndex = (file: number, rank: number) => rank * 8 + file;
export const onBoard = (file: number, rank: number) => file >= 0 && file < 8 && rank >= 0 && rank < 8;
export const isDark = (sq: number) => (fileOf(sq) + rankOf(sq)) % 2 === 0;

export const colorOf = (p: number): Color | 0 => (p === 0 ? 0 : p <= 2 ? WHITE : BLACK);
export const isKingPiece = (p: number) => p === W_KING || p === B_KING;
export const manOf = (c: Color) => (c === WHITE ? W_MAN : B_MAN);
export const kingOf = (c: Color) => (c === WHITE ? W_KING : B_KING);

export const SQUARE_NAMES: string[] = [];
for (let sq = 0; sq < 64; sq++) {
  SQUARE_NAMES.push(String.fromCharCode(97 + fileOf(sq)) + (rankOf(sq) + 1));
}
const NAME_TO_SQ: Record<string, number> = {};
SQUARE_NAMES.forEach((n, i) => (NAME_TO_SQ[n] = i));

export const sqName = (sq: number) => SQUARE_NAMES[sq];

/** Russian field numbering: a1=1, c1=2, ... h8=32 (dark squares only). */
export const FIELD_TO_SQ: number[] = [];
export const SQ_TO_FIELD: number[] = new Array(64).fill(0);
{
  let n = 0;
  for (let rank = 0; rank < 8; rank++) {
    for (let file = 0; file < 8; file++) {
      const sq = sqIndex(file, rank);
      if (!isDark(sq)) continue;
      n++;
      FIELD_TO_SQ[n] = sq;
      SQ_TO_FIELD[sq] = n;
    }
  }
}

const DIRS: Array<[number, number]> = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

export function startPosition(): Position {
  const board = new Uint8Array(64);
  for (const [file, rank] of [
    [0, 0], [2, 0], [4, 0], [6, 0],
    [1, 1], [3, 1], [5, 1], [7, 1],
    [0, 2], [2, 2], [4, 2], [6, 2],
  ] as const) {
    board[sqIndex(file, rank)] = W_MAN;
  }
  for (const [file, rank] of [
    [1, 7], [3, 7], [5, 7], [7, 7],
    [0, 6], [2, 6], [4, 6], [6, 6],
    [1, 5], [3, 5], [5, 5], [7, 5],
  ] as const) {
    board[sqIndex(file, rank)] = B_MAN;
  }
  return { board, turn: WHITE };
}

export function clonePosition(pos: Position): Position {
  return { board: new Uint8Array(pos.board), turn: pos.turn };
}

/** Our canonical FEN: `W:Wa1,c3:Kd4` (K = king). Compatible with PDN FEN. */
export function toFen(pos: Position): string {
  const white: string[] = [];
  const black: string[] = [];
  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (!p) continue;
    const letter = p === W_KING || p === B_KING ? 'K' : '';
    const name = sqName(sq) + letter;
    if (colorOf(p) === WHITE) white.push('W' + name);
    else black.push('B' + name);
  }
  return `${pos.turn === WHITE ? 'W' : 'B'}:${white.join(',')}:${black.join(',')}`;
}

export function toFieldFen(pos: Position): string {
  const white: string[] = [];
  const black: string[] = [];
  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (!p) continue;
    const num = SQ_TO_FIELD[sq];
    const k = isKingPiece(p) ? 'K' : '';
    if (colorOf(p) === WHITE) white.push(k + num);
    else black.push(k + num);
  }
  return `${pos.turn === WHITE ? 'W' : 'B'}:W${white.join(',')}:B${black.join(',')}`;
}

interface FenToken {
  sq: number;
  color?: Color;
  king: boolean;
}

/** Parses one FEN piece token: `Wa3`, `a3`, `W31`, `31`, `a3K`, `K31`. */
function parseFenToken(token: string): FenToken | null {
  const algebraic = token.match(/^([WBwb]?)([a-h][1-8])([Kk]?)$/);
  if (algebraic) {
    return {
      sq: NAME_TO_SQ[algebraic[2]],
      color: algebraic[1] ? (/[Ww]/.test(algebraic[1]) ? WHITE : BLACK) : undefined,
      king: !!algebraic[3],
    };
  }
  const numeric = token.match(/^([WBwb]?)(\d{1,2})([Kk]?)$/);
  if (numeric) {
    const n = Number(numeric[2]);
    if (n < 1 || n > 32) return null;
    return {
      sq: FIELD_TO_SQ[n],
      color: numeric[1] ? (/[Ww]/.test(numeric[1]) ? WHITE : BLACK) : undefined,
      king: !!numeric[3],
    };
  }
  const kingFirst = token.match(/^([WBwb]?)[Kk]([WBwb]?)([a-h][1-8]|\d{1,2})$/);
  if (kingFirst) {
    const sq = /[a-h]/.test(kingFirst[3]) ? NAME_TO_SQ[kingFirst[3]] : FIELD_TO_SQ[Number(kingFirst[3])];
    if (sq === undefined) return null;
    const prefix = kingFirst[2] || kingFirst[1];
    return { sq, color: prefix ? (/[Ww]/.test(prefix) ? WHITE : BLACK) : undefined, king: true };
  }
  return null;
}

/** Accepts PDN FEN in algebraic or 1-32 field notation, with or without colours. */
export function parseFen(fen: string): Position {
  const board = new Uint8Array(64);
  const text = fen.trim();
  if (!text) return startPosition();
  const parts = text.split(':');
  let turn: Color = WHITE;
  let start = 0;
  if (parts.length > 1 && /^[WBwb]$/.test(parts[0].trim())) {
    turn = parts[0].trim().toUpperCase() === 'W' ? WHITE : BLACK;
    start = 1;
  }
  for (let i = start; i < parts.length; i++) {
    const raw = parts[i].trim();
    if (!raw) continue;
    // The colour written once at the head of a group applies to its tokens.
    const groupColor: Color | 0 = /^[Ww]/.test(raw) ? WHITE : /^[Bb]/.test(raw) ? BLACK : 0;
    for (const tokenRaw of raw.split(/[,;\s]+/)) {
      const token = tokenRaw.trim();
      if (!token) continue;
      const parsed = parseFenToken(token);
      if (!parsed) continue;
      const color: Color = parsed.color ?? (groupColor || WHITE);
      board[parsed.sq] = parsed.king ? kingOf(color) : manOf(color);
    }
  }
  return { board, turn };
}

export const START_FEN = toFen(startPosition());

function isPromotionSquare(sq: number, color: Color) {
  return color === WHITE ? rankOf(sq) === 7 : rankOf(sq) === 0;
}

/*
 * Captured pieces are removed only when the whole move is finished, so they
 * stay on the board and block the path (the Turkish-strike rule). Only the
 * square the capturing piece has just left counts as empty.
 */
function occupiedBy(board: Board, sq: number, origin: number) {
  if (sq === origin) return false;
  return board[sq] !== EMPTY;
}

function findCaptures(
  board: Board,
  color: Color,
  origin: number,
  sq: number,
  isKing: boolean,
  caps: number[],
  landings: number[],
  out: Move[],
) {
  let extended = false;
  for (const [df, dr] of DIRS) {
    if (!isKing) {
      const f = fileOf(sq) + df;
      const r = rankOf(sq) + dr;
      if (!onBoard(f, r)) continue;
      const target = sqIndex(f, r);
      if (!occupiedBy(board, target, origin)) continue;
      if (colorOf(board[target]) === color) continue;
      if (caps.includes(target)) continue;
      const lf = f + df;
      const lr = r + dr;
      if (!onBoard(lf, lr)) continue;
      const land = sqIndex(lf, lr);
      if (occupiedBy(board, land, origin)) continue;
      extended = true;
      const promoted = isKing || isPromotionSquare(land, color);
      findCaptures(board, color, origin, land, promoted, caps.concat(target), landings.concat(land), out);
    } else {
      let f = fileOf(sq) + df;
      let r = rankOf(sq) + dr;
      while (onBoard(f, r) && !occupiedBy(board, sqIndex(f, r), origin)) {
        f += df;
        r += dr;
      }
      if (!onBoard(f, r)) continue;
      const target = sqIndex(f, r);
      if (colorOf(board[target]) === color) continue;
      if (caps.includes(target)) continue; // that piece is down but still blocks
      let lf = f + df;
      let lr = r + dr;
      while (onBoard(lf, lr)) {
        const land = sqIndex(lf, lr);
        if (occupiedBy(board, land, origin)) break;
        extended = true;
        findCaptures(board, color, origin, land, true, caps.concat(target), landings.concat(land), out);
        lf += df;
        lr += dr;
      }
    }
  }
  if (!extended && caps.length > 0) {
    out.push({
      from: origin,
      to: landings[landings.length - 1],
      path: [origin, ...landings],
      caps,
      promoted: isKing,
    });
  }
}

function quietMoves(board: Board, color: Color, sq: number, out: Move[]) {
  const piece = board[sq];
  const king = isKingPiece(piece);
  for (const [df, dr] of DIRS) {
    if (!king) {
      if (dr !== color) continue; // men only step forward
      const f = fileOf(sq) + df;
      const r = rankOf(sq) + dr;
      if (!onBoard(f, r)) continue;
      const target = sqIndex(f, r);
      if (board[target] !== EMPTY) continue;
      out.push({
        from: sq,
        to: target,
        path: [sq, target],
        caps: [],
        promoted: isPromotionSquare(target, color),
      });
      continue;
    }
    let f = fileOf(sq) + df;
    let r = rankOf(sq) + dr;
    while (onBoard(f, r)) {
      const target = sqIndex(f, r);
      if (board[target] !== EMPTY) break;
      out.push({ from: sq, to: target, path: [sq, target], caps: [], promoted: true });
      f += df;
      r += dr;
    }
  }
}

export function legalMoves(pos: Position): Move[] {
  const captures: Move[] = [];
  const board = pos.board;
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (!p || colorOf(p) !== pos.turn) continue;
    findCaptures(board, pos.turn, sq, sq, isKingPiece(p), [], [], captures);
  }
  if (captures.length) return captures;
  const quiets: Move[] = [];
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (!p || colorOf(p) !== pos.turn) continue;
    quietMoves(board, pos.turn, sq, quiets);
  }
  return quiets;
}

export function applyMove(pos: Position, move: Move): Position {
  const board = new Uint8Array(pos.board);
  const piece = board[move.from];
  board[move.from] = EMPTY;
  for (const c of move.caps) board[c] = EMPTY;
  const color = colorOf(piece) as Color;
  board[move.to] = move.promoted ? kingOf(color) : piece;
  return { board, turn: (pos.turn === WHITE ? BLACK : WHITE) as Color };
}

export function moveNotation(move: Move): string {
  const sep = move.caps.length ? ':' : '-';
  if (!move.caps.length) return `${sqName(move.from)}${sep}${sqName(move.to)}`;
  return move.path.map(sqName).join(sep);
}

export function findMoveBySquares(pos: Position, squares: number[]): Move | null {
  if (squares.length < 2) return null;
  const from = squares[0];
  const to = squares[squares.length - 1];
  const moves = legalMoves(pos);
  const candidates = moves.filter((m) => m.from === from && m.to === to);
  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0];
  const exact = candidates.find((m) => m.path.length === squares.length && m.path.every((s, i) => s === squares[i]));
  if (exact) return exact;
  const ordered = candidates.find((m) => {
    let idx = 0;
    for (const land of squares.slice(1)) {
      const found = m.path.indexOf(land, idx + 1);
      if (found < 0) return false;
      idx = found;
    }
    return true;
  });
  return ordered ?? candidates[0];
}

/** Parses "c3-d4", "b4:d6:f8", "b4:f8", "32-28" and "c3xd4". */
export function parseMove(pos: Position, text: string): Move | null {
  const cleaned = text.trim().toLowerCase().replace(/[^a-h0-9x:\-]/g, '');
  if (!cleaned) return null;
  const parts = cleaned.split(/[-x:]/).filter(Boolean);
  const squares: number[] = [];
  for (const part of parts) {
    let sq: number | null = null;
    if (/^[a-h][1-8]$/.test(part)) sq = NAME_TO_SQ[part];
    else if (/^\d{1,2}$/.test(part)) {
      const n = Number(part);
      if (n >= 1 && n <= 32) sq = FIELD_TO_SQ[n];
    }
    if (sq === null) return null;
    squares.push(sq);
  }
  return findMoveBySquares(pos, squares);
}

export function pieceCount(pos: Position, color: Color) {
  let men = 0;
  let kings = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (!p || colorOf(p) !== color) continue;
    if (isKingPiece(p)) kings++;
    else men++;
  }
  return { men, kings, total: men + kings };
}

export function materialBalance(pos: Position) {
  const w = pieceCount(pos, WHITE);
  const b = pieceCount(pos, BLACK);
  return w.men * 100 + w.kings * 300 - (b.men * 100 + b.kings * 300);
}

export function positionKey(pos: Position): string {
  let key = pos.turn === WHITE ? 'W' : 'B';
  for (let sq = 0; sq < 64; sq++) key += pos.board[sq].toString(36);
  return key;
}

export type GameStatus =
  | { over: false }
  | { over: true; result: 'white' | 'black' | 'draw'; reason: string };

export function gameStatus(pos: Position, quietPlies = 0): GameStatus {
  const moves = legalMoves(pos);
  if (!moves.length) {
    return {
      over: true,
      result: pos.turn === WHITE ? 'black' : 'white',
      reason: 'Yurish yo‘q — raqib yutdi',
    };
  }
  if (quietPlies >= 30) return { over: true, result: 'draw', reason: '30 yurishlik durang qoidasi' };
  const w = pieceCount(pos, WHITE);
  const b = pieceCount(pos, BLACK);
  if (w.total === 1 && b.total === 1 && w.kings === 1 && b.kings === 1) {
    return { over: true, result: 'draw', reason: 'Bitta damka — durang' };
  }
  return { over: false };
}

export function isQuietMove(move: Move) {
  const manual = move.caps.length === 0;
  return manual;
}

/** Squares a move passes through (for drawing arrows). */
export function moveArrow(move: Move): number[] {
  return move.path;
}
