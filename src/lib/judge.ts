/*
 * Move judging shared by the teacher tips and the game review.
 *
 * The engine scores in centipawns (one man = 100), so a loss is measured in
 * men: below ~0.15 it is noise, above ~1.9 something real was thrown away.
 * Short searches give noisy scores, which is why the callers analyse deeper
 * before asking for a verdict.
 */
import {
  BLACK,
  WHITE,
  applyMove,
  isKingPiece,
  legalMoves,
  moveNotation,
  parseFen,
  parseMove,
  sqName,
} from '../engine/rules';

export const LIMITS = {
  exact: 12, // indistinguishable from the best move
  good: 35, // fine, but not the strongest
  inaccuracy: 80, // ~0.4-0.8 man of value
  mistake: 160, // a full man or more
};

export type Note = '' | '★' | '✓' | '?!' | '?' | '??';

export function judgeNote(loss: number, isBest: boolean, onlyMove = false): Note {
  if (onlyMove) return '';
  const l = Math.max(0, loss);
  if (l <= LIMITS.exact) return isBest ? '★' : '✓';
  if (l <= LIMITS.good) return '✓';
  if (l <= LIMITS.inaccuracy) return '?!';
  if (l <= LIMITS.mistake) return '?';
  return '??';
}

export const NOTE_WORD: Record<string, string> = {
  '★': 'eng kuchli yurish',
  '✓': 'yaxshi yurish',
  '?!': 'noaniq yurish',
  '?': 'xato',
  '??': 'qo‘pol xato',
};

const MATE_CP = 900_000;

/**
 * Loss of a move in centipawns, from the mover's point of view. Both inputs
 * are engine scores of their own position (side to move), so a positive sum
 * means the mover gave something away. Mate scores need their own handling:
 * numbers near a million cannot be added meaningfully.
 */
export function lossBetween(pre: number, post: number): number {
  if (pre >= MATE_CP) return post >= MATE_CP ? 500 : 0; // still winning / still winning
  if (pre <= -MATE_CP) return 0; // already lost, nothing left to lose
  return Math.min(400, Math.max(0, pre + post));
}

/** Value of a loss in men, e.g. `0.6 tosh`. */
export function lossText(loss: number): string {
  const men = Math.abs(loss) / 100;
  if (men < 0.05) return 'deyarli yo‘qotishsiz';
  return `~${men < 1 ? men.toFixed(1) : men.toFixed(0)} tosh`;
}

function centreDistance(sq: number): number {
  return Math.abs((sq & 7) - 3.5) + Math.abs((sq >> 3) - 3.5);
}

/** What a move actually does, in plain draughts terms. */
export function moveIdea(fen: string, notation: string): string {
  const pos = parseFen(fen);
  const mv = parseMove(pos, notation);
  if (!mv) return '';
  const bits: string[] = [];

  if (mv.caps.length >= 2) bits.push(`${mv.caps.length} toshni ketma-ket oladi`);
  else if (mv.caps.length === 1) bits.push('bitta toshni oladi');
  if (mv.promoted) bits.push('damka bo‘ladi');

  const wasKing = isKingPiece(pos.board[mv.from]);
  const advance = pos.turn === WHITE ? (mv.to >> 3) - (mv.from >> 3) : (mv.from >> 3) - (mv.to >> 3);

  if (wasKing) {
    if (centreDistance(mv.to) < centreDistance(mv.from)) bits.push(`damka ${sqName(mv.to)} orqali markazga chiqadi`);
    else bits.push(`damka ${sqName(mv.to)} katagiga faol chiziqqa o‘tadi`);
  } else if (advance > 0 && !mv.promoted) {
    const toRank = mv.to >> 3;
    const promotionRank = pos.turn === WHITE ? 6 : 1;
    bits.push(
      toRank === promotionRank
        ? `${sqName(mv.to)} katagidan damkaga bir qadam qoladi`
        : `${sqName(mv.to)} katagiga oldinga o‘tadi`,
    );
  } else if (!mv.caps.length) {
    bits.push(`${sqName(mv.to)} katagiga o‘tadi`);
  }

  const backRank = pos.turn === WHITE ? 0 : 7;
  if (!wasKing && mv.from >> 3 === backRank && !mv.caps.length) {
    bits.push('o‘z orqa qatorini bo‘shatadi');
  }

  const after = applyMove(pos, mv);
  const replies = legalMoves(after);
  const captures = replies.filter((m) => m.caps.length > 0);
  if (captures.length) {
    const worst = captures.reduce((a, b) => (b.caps.length > a.caps.length ? b : a));
    bits.push(`qarshi tomonda ${moveNotation(worst)} zarbi bor`);
  } else if (replies.length === 0) {
    bits.push('qarshi tomonda yurish qolmaydi');
  }

  if (!bits.length) {
    if (pos.turn === WHITE) bits.push('oq toshni rivojlantiradi');
    else bits.push('qora toshni rivojlantiradi');
  }
  return bits.join(', ');
}

export interface MistakeInput {
  fen: string;
  played: string;
  best: string;
  loss: number;
  note: Note;
  pv?: string[];
}

/**
 * Grandmaster-style explanation: what was played, what was stronger and why,
 * how much it costs, and the line the engine expects.
 */
export function explainMistake({ fen, played, best, loss, note, pv = [] }: MistakeInput): string {
  const playedIdea = moveIdea(fen, played);
  const bestIdea = moveIdea(fen, best);

  if (played === best || loss < LIMITS.good) {
    const ideaText = playedIdea ? `: ${playedIdea}` : '';
    return `${played} — ${NOTE_WORD[note] ?? 'yaxshi yurish'}${ideaText}.`;
  }

  const price = `Bu ${lossText(loss)} turadi.`;
  const gain = bestIdea ? `${best} kuchliroq edi: ${bestIdea}.` : `${best} kuchliroq edi.`;
  const why = playedIdea ? ` Sizning yurishingiz: ${playedIdea}.` : '';
  const line = pv.length > 1 ? ` Dvigatel davomi: ${pv.slice(0, 5).join(' ')}.` : '';

  return `${played} — ${NOTE_WORD[note] ?? 'xato'}. ${price} ${gain}${why}${line}`;
}

/** Short verdict for the eval bar / chips. */
export function scoreWord(score: number): string {
  if (score >= 500) return 'yutilgan pozitsiya';
  if (score >= 150) return 'sezilarli ustunlik';
  if (score >= 40) return 'biroz ustunlik';
  if (score <= -500) return 'yutqazilgan pozitsiya';
  if (score <= -150) return 'jiddiy kamchilik';
  if (score <= -40) return 'biroz kamchilik';
  return 'teng pozitsiya';
}

/** Which side stands better, from white's point of view. */
export function leaderWord(whitePov: number): string {
  if (whitePov >= 40) return 'oq tomonda';
  if (whitePov <= -40) return 'qora tomonda';
  return 'teng';
}

export function squareName(sq: number): string {
  return sqName(sq);
}

export const SIDE_NAME = (turn: number) => (turn === WHITE ? 'oq' : turn === BLACK ? 'qora' : '—');
