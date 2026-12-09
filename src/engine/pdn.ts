/*
 * PDN (Portable Draughts Notation) reader.
 * Handles tags, movetext, comments, NAGs, variations, numeric and algebraic
 * squares, multiple games per file and the `[FEN]` setup tag.
 */
import { type Move, type Position, applyMove, parseFen, parseMove, positionKey, START_FEN } from './rules';

export interface PdnGame {
  tags: Record<string, string>;
  moves: string[];
  comments: string[];
  raw: string;
  index: number;
}

export interface PdnError {
  game: number;
  ply: number;
  move: string;
  message: string;
}

export interface ParsedPdn {
  games: PdnGame[];
  errors: PdnError[];
  invalid: number;
  positions: number;
  /** validated games with their full position list */
  played: Array<{ game: PdnGame; fens: string[]; moves: string[] }>;
}

const TAG_RE = /^\[\s*([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/;

function stripComments(text: string): { moves: string; comments: string[] } {
  const comments: string[] = [];
  let out = '';
  let i = 0;
  let variationDepth = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '{') {
      const end = text.indexOf('}', i);
      const body = text.slice(i + 1, end < 0 ? text.length : end);
      comments.push(body.trim());
      i = end < 0 ? text.length : end + 1;
      continue;
    }
    if (ch === ';') {
      const end = text.indexOf('\n', i);
      comments.push(text.slice(i + 1, end < 0 ? text.length : end).trim());
      i = end < 0 ? text.length : end;
      continue;
    }
    if (ch === '(') {
      variationDepth++;
      i++;
      continue;
    }
    if (ch === ')') {
      variationDepth = Math.max(0, variationDepth - 1);
      i++;
      continue;
    }
    if (variationDepth === 0) out += ch;
    i++;
  }
  return { moves: out, comments };
}

export function splitGames(text: string): PdnGame[] {
  const games: PdnGame[] = [];
  const lines = text.split(/\r?\n/);
  let tags: Record<string, string> = {};
  let movetext: string[] = [];
  let idx = 0;

  const flush = () => {
    const body = movetext.join('\n').trim();
    if (Object.keys(tags).length === 0 && !body) {
      tags = {};
      movetext = [];
      return;
    }
    const { moves, comments } = stripComments(body);
    const tokens = moves
      .replace(/\r/g, ' ')
      .split(/\s+/)
      .map((t) => t.trim())
      .filter((t) => t && !/^\d+\.+$/.test(t) && !/^\$\d+$/.test(t) && !/^[!?★✓]+$/.test(t));
    const moveTokens = tokens.filter(
      (t) =>
        /^([a-h][1-8]|\d{1,2})\s*[-x:]\s*[a-h1-8]/i.test(t) && !/^\d+-\d+$/.test(t) && !/^[01]-[01]$/.test(t) && t !== '1-0' && t !== '0-1' && t !== '2-0' && t !== '0-2' && t !== '1/2-1/2' && t !== '*',
    );
    games.push({ tags, moves: moveTokens, comments, raw: '', index: idx++ });
    tags = {};
    movetext = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();
    const tag = trimmed.match(TAG_RE);
    if (tag) {
      if (movetext.length && Object.keys(tags).length) flush();
      tags[tag[1]] = tag[2].replace(/\\"/g, '"');
      continue;
    }
    if (!trimmed) continue;
    movetext.push(line);
  }
  flush();
  return games.filter((g) => Object.keys(g.tags).length > 0 || g.moves.length > 0);
}

export function gameStartPosition(game: PdnGame): Position {
  return game.tags.FEN ? parseFen(game.tags.FEN) : parseFen(START_FEN);
}

export interface ReplayResult {
  ok: boolean;
  moves: Move[];
  fens: string[];
  error?: PdnError;
}

/** Replays a game with the real engine, so an illegal PDN can never pass. */
export function replayGame(game: PdnGame, index = 0): ReplayResult {
  let pos = gameStartPosition(game);
  const moves: Move[] = [];
  const fens: string[] = [positionKey(pos)];
  for (let i = 0; i < game.moves.length; i++) {
    const move = parseMove(pos, game.moves[i]);
    if (!move) {
      return {
        ok: false,
        moves,
        fens,
        error: { game: index, ply: i + 1, move: game.moves[i], message: 'Yurish qoidalarga mos emas' },
      };
    }
    moves.push(move);
    pos = applyMove(pos, move);
    fens.push(positionKey(pos));
  }
  return { ok: true, moves, fens };
}

export function parsePdn(text: string): ParsedPdn {
  const games = splitGames(text);
  const errors: PdnError[] = [];
  const played: ParsedPdn['played'] = [];
  let positions = 0;
  for (const game of games) {
    const result = replayGame(game, game.index);
    if (!result.ok) {
      if (result.error) errors.push(result.error);
      continue;
    }
    if (!game.moves.length) continue;
    played.push({ game, fens: result.fens, moves: result.moves.map((m) => m.from + ':' + m.to) });
    positions += result.fens.length;
  }
  return { games, errors, invalid: games.length - played.length, positions, played };
}
