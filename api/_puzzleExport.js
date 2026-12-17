/**
 * Masala JSON eksporti (faqat adminlar uchun bot funksiyasi).
 *
 * Manba: `api/_puzzles.js` (q01–q60) va `api/_puzzleExportDb.js` (puzzles-1..3,
 * `bun scripts/gen-puzzle-export-db.ts` bilan yasaladi).
 *
 * Asosiy yordamchi: `puzzleToExportJson(row)` — FEN va yurish yozuvlarini
 * video generatorga mos JSON strukturasiga aylantiradi:
 *   { id, difficulty, title, winInMoves,
 *     initialPosition: { white, whiteKings, black, blackKings },
 *     moves: [{ from, to, captured, notation }] }
 */
import { PUZZLES } from './_puzzles.js';
import { PUZZLE_EXPORT_ROWS } from './_puzzleExportDb.js';

const FILES = 'abcdefgh';
const DIFFICULTY = { 1: 'OSON', 2: 'O‘RTA', 3: 'QIYIN' };

export function difficultyLabel(level) {
  return DIFFICULTY[Number(level)] ?? 'OSON';
}

export function winMovesFor(row) {
  return Math.max(1, Math.ceil((row.line?.length ?? 0) / 2));
}

function levelFromTheme(theme) {
  const text = String(theme ?? '');
  if (/^Oson/i.test(text)) return 1;
  if (/^O[‘'ʻ]rta/i.test(text)) return 2;
  if (/^Qiyin/i.test(text)) return 3;
  return 1;
}

const idx = (file, rank) => rank * 8 + file;
const fileOf = (sq) => sq & 7;
const rankOf = (sq) => sq >> 3;
const sqName = (sq) => FILES[fileOf(sq)] + (rankOf(sq) + 1);

const NAME_TO_SQ = {};
for (let rank = 0; rank < 8; rank++) {
  for (let file = 0; file < 8; file++) NAME_TO_SQ[FILES[file] + (rank + 1)] = idx(file, rank);
}

/** Rus shashkasi 1–32 maydon raqamlari: a1=1, c1=2, ... h8=32. */
const FIELD_TO_SQ = [];
{
  let n = 0;
  for (let rank = 0; rank < 8; rank++) {
    for (let file = 0; file < 8; file++) {
      if ((file + rank) % 2 === 0) {
        n += 1;
        FIELD_TO_SQ[n] = idx(file, rank);
      }
    }
  }
}

function parseFenToken(token) {
  let m = token.match(/^([WBwb]?)([a-h][1-8])([Kk]?)$/);
  if (m) {
    return {
      sq: NAME_TO_SQ[m[2]],
      color: m[1] ? (/[Ww]/.test(m[1]) ? 'W' : 'B') : null,
      king: Boolean(m[3]),
    };
  }
  m = token.match(/^([WBwb]?)(\d{1,2})([Kk]?)$/);
  if (m) {
    const n = Number(m[2]);
    if (n < 1 || n > 32) return null;
    return {
      sq: FIELD_TO_SQ[n],
      color: m[1] ? (/[Ww]/.test(m[1]) ? 'W' : 'B') : null,
      king: Boolean(m[3]),
    };
  }
  m = token.match(/^([WBwb]?)[Kk]([WBwb]?)([a-h][1-8]|\d{1,2})$/);
  if (m) {
    const square = m[3];
    const sq = /[a-h]/.test(square) ? NAME_TO_SQ[square] : FIELD_TO_SQ[Number(square)];
    if (sq === undefined) return null;
    const prefix = m[2] || m[1];
    return {
      sq,
      color: prefix ? (/[Ww]/.test(prefix) ? 'W' : 'B') : null,
      king: true,
    };
  }
  return null;
}

/** FEN ni taxtaga ajratadi: `{ board, turn }`, board — 64 katak. */
export function parseFenPosition(fen) {
  const board = new Array(64).fill(null);
  const parts = String(fen ?? '').trim().split(':');
  let turn = 'W';
  let start = 0;
  if (parts.length > 1 && /^[WBwb]$/.test(parts[0].trim())) {
    turn = parts[0].trim().toUpperCase();
    start = 1;
  }
  for (let i = start; i < parts.length; i++) {
    const raw = parts[i].trim();
    if (!raw) continue;
    const groupColor = /^[Ww]/.test(raw) ? 'W' : /^[Bb]/.test(raw) ? 'B' : null;
    for (const token of raw.split(/[,;\s]+/)) {
      if (!token) continue;
      const parsed = parseFenToken(token);
      if (!parsed) continue;
      const color = parsed.color ?? groupColor ?? 'W';
      if (color === 'W') board[parsed.sq] = { white: true, king: parsed.king };
      else board[parsed.sq] = { white: false, king: parsed.king };
    }
  }
  return { board, turn };
}

function parseNotationSquares(cleaned) {
  const parts = cleaned.split(/[-x:]/).filter(Boolean);
  if (parts.length < 2) return null;
  const squares = [];
  for (const part of parts) {
    let sq;
    if (/^[a-h][1-8]$/.test(part)) sq = NAME_TO_SQ[part];
    else if (/^\d{1,2}$/.test(part)) {
      const n = Number(part);
      if (n >= 1 && n <= 32) sq = FIELD_TO_SQ[n];
    }
    if (sq === undefined) return null;
    squares.push(sq);
  }
  return squares;
}

function isPromotionSquare(sq, white) {
  return white ? rankOf(sq) === 7 : rankOf(sq) === 0;
}

/**
 * Yurishlar ro'yxatini (`["c3-b4", "b4:d6:f8", ...]`) boshlang'ich taxta bilan
 * birga qayta o'ynab, har bir yurish uchun from/to/captured/notation beradi.
 */
export function buildMovesExport(fen, line) {
  const { board, turn } = parseFenPosition(fen);
  let side = turn;
  const moves = [];

  for (const raw of line) {
    const cleaned = String(raw ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-h0-9x:\-]/g, '');
    const squares = parseNotationSquares(cleaned);
    if (!squares) throw new Error(`yurish o‘qilmadi: ${raw}`);
    const fromSq = squares[0];
    const landings = squares.slice(1);
    const piece = board[fromSq];
    if (!piece) throw new Error(`yurishda dona yo‘q: ${raw}`);
    if (piece.white !== (side === 'W')) throw new Error(`navbat mos emas: ${raw}`);
    const capture = cleaned.includes(':') || cleaned.includes('x');

    if (!capture) {
      if (landings.length !== 1) throw new Error(`tinch yurish xato: ${raw}`);
      const toSq = landings[0];
      if (board[toSq]) throw new Error(`tinch yurish band katakka: ${raw}`);
      board[fromSq] = null;
      if (!piece.king && isPromotionSquare(toSq, piece.white)) piece.king = true;
      board[toSq] = piece;
      moves.push({
        from: sqName(fromSq),
        to: sqName(toSq),
        captured: [],
        notation: `${sqName(fromSq)}-${sqName(toSq)}`,
      });
    } else {
      const capturedSq = [];
      const capturedSet = new Set();
      let cur = fromSq;
      for (const landing of landings) {
        const df = Math.sign(fileOf(landing) - fileOf(cur));
        const dr = Math.sign(rankOf(landing) - rankOf(cur));
        if (!df || !dr || Math.abs(fileOf(landing) - fileOf(cur)) !== Math.abs(rankOf(landing) - rankOf(cur))) {
          throw new Error(`zarb diagonal emas: ${raw}`);
        }
        let f = fileOf(cur) + df;
        let r = rankOf(cur) + dr;
        let found = null;
        while (f !== fileOf(landing) || r !== rankOf(landing)) {
          const at = idx(f, r);
          // Taxtada turgan donalar zarb tugaguncha joyida qoladi (turk zarbi).
          if (at !== fromSq && board[at]) {
            found = at;
            break;
          }
          f += df;
          r += dr;
        }
        if (found === null) throw new Error(`urilgan dona topilmadi: ${raw}`);
        const victim = board[found];
        if (victim.white === piece.white) throw new Error(`o‘z donasi urilgan: ${raw}`);
        if (capturedSet.has(found)) throw new Error(`dona ikki marta urilgan: ${raw}`);
        capturedSet.add(found);
        capturedSq.push(found);
        cur = landing;
      }
      board[fromSq] = null;
      for (const c of capturedSq) board[c] = null;
      const toSq = landings[landings.length - 1];
      if (!piece.king && isPromotionSquare(toSq, piece.white)) piece.king = true;
      board[toSq] = piece;
      moves.push({
        from: sqName(fromSq),
        to: sqName(toSq),
        captured: capturedSq.map(sqName),
        notation: [fromSq, ...landings].map(sqName).join(':'),
      });
    }
    side = side === 'W' ? 'B' : 'W';
  }
  return moves;
}

/** Bitta masalani talab qilingan aniq JSON strukturasiga aylantiradi. */
export function puzzleToExportJson(row) {
  const line = Array.isArray(row.line) ? row.line : [];
  const { board, turn } = parseFenPosition(row.fen);
  const initialPosition = { white: [], whiteKings: [], black: [], blackKings: [] };
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq];
    if (!p) continue;
    const name = sqName(sq);
    if (p.white) (p.king ? initialPosition.whiteKings : initialPosition.white).push(name);
    else (p.king ? initialPosition.blackKings : initialPosition.black).push(name);
  }
  initialPosition.white.sort();
  initialPosition.whiteKings.sort();
  initialPosition.black.sort();
  initialPosition.blackKings.sort();

  return {
    id: row.id,
    difficulty: difficultyLabel(row.level),
    title: turn === 'W' ? 'Oq yuradi va yutadi' : 'Qora yuradi va yutadi',
    winInMoves: Math.max(1, Math.ceil(line.length / 2)),
    initialPosition,
    moves: buildMovesExport(row.fen, line),
  };
}

let allRows = null;

/** Barcha eksport masalalari: avval bot masalalari (q01–q60), keyin chuqur baza. */
export function allExportPuzzles() {
  if (allRows) return allRows;
  allRows = [
    ...PUZZLES.map((p) => ({
      id: p.id,
      fen: p.fen,
      line: p.line,
      level: levelFromTheme(p.theme),
    })),
    ...PUZZLE_EXPORT_ROWS.map(([id, fen, level, line]) => ({ id, fen, line, level })),
  ];
  return allRows;
}

export function findExportPuzzle(rawId) {
  const id = String(rawId ?? '').trim().toLowerCase();
  if (!id) return null;
  return allExportPuzzles().find((row) => row.id.toLowerCase() === id) ?? null;
}

/** ID bo'yicha tayyor JSON obyekti; masala topilmasa yoki xato bo'lsa `null`. */
export function exportPuzzleJson(rawId) {
  const row = findExportPuzzle(rawId);
  if (!row) return null;
  try {
    return puzzleToExportJson(row);
  } catch (err) {
    console.error('puzzle export xatosi:', row.id, err);
    return null;
  }
}
