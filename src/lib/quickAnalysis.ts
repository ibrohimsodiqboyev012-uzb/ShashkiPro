/**
 * O'yindan keyingi tezkor tahlil yordamchilari.
 *
 * Server faqat yurishlarni saqlaydi (`from`, `to`, `captured`). Bu modul ularni
 * qoidalar dvigateli bilan qayta o'ynab, pozitsiyalar zanjirini va asosiy
 * nuqtalarni topadi:
 *   • 🔥 eng ko'p dona urilgan yurish;
 *   • ⚠️ katta zarbani boy bergan yurish (keyingi javobda 2+ dona ketdi).
 */
import {
  START_FEN,
  applyMove,
  legalMoves,
  moveNotation,
  parseFen,
  sqName,
  toFen,
  type Move,
} from '../engine/rules';
import type { PvpHistoryMove } from './pvp';

export interface Step {
  /** Yurish raqami (1 dan boshlanadi). */
  ply: number;
  notation: string;
  caps: number;
  move: Move;
}

export interface Replay {
  fens: string[];
  steps: Step[];
}

export interface Highlight {
  ply: number;
  caps: number;
  notation: string;
}

/** Saqlangan yurishlardan pozitsiyalar zanjirini quradi. */
export function replayHistory(moves: PvpHistoryMove[]): Replay | null {
  let pos = parseFen(START_FEN);
  const fens = [toFen(pos)];
  const steps: Step[] = [];

  for (const stored of moves) {
    const legal = legalMoves(pos);
    const same = legal.filter((move) => move.from === stored.from && move.to === stored.to);
    const caps = stored.captured?.length ?? 0;
    const chosen = same.find((move) => move.caps.length === caps) ?? same[0] ?? null;
    if (!chosen) return null;
    pos = applyMove(pos, chosen);
    fens.push(toFen(pos));
    steps.push({ ply: steps.length + 1, notation: moveNotation(chosen), caps: chosen.caps.length, move: chosen });
  }

  return steps.length ? { fens, steps } : null;
}

/** Eng katta zarba va eng katta boy berish. */
export function findHighlights(steps: Step[]): { best: Highlight | null; worst: Highlight | null } {
  const strikes = steps
    .filter((step) => step.caps >= 2)
    .sort((a, b) => b.caps - a.caps || b.ply - a.ply);
  const top = strikes[0] ?? null;

  const misses: Highlight[] = [];
  for (let i = 0; i < steps.length - 1; i += 1) {
    if (steps[i].caps === 0 && steps[i + 1].caps >= 2) {
      misses.push({ ply: steps[i].ply, caps: steps[i + 1].caps, notation: steps[i].notation });
    }
  }
  const worst = misses.sort((a, b) => b.caps - a.caps)[0] ?? null;

  return {
    best: top ? { ply: top.ply, caps: top.caps, notation: top.notation } : null,
    worst,
  };
}

/**
 * Reels studiyasi uchun JSON (`ReelsStudio.tsx` formatida).
 * `comboStartMove` — eng katta zarba qaysi yurishda boshlanadi.
 */
export function buildReels(options: {
  name: string;
  result?: string;
  steps: Step[];
  comboMove?: number;
}): string {
  return JSON.stringify(
    {
      name: options.name,
      result: options.result ?? null,
      moves: options.steps.map((step) => ({
        from: sqName(step.move.from),
        to: sqName(step.move.to),
        captured: step.move.caps.map(sqName),
        notation: step.notation,
      })),
      comboStartMove: options.comboMove ?? 0,
    },
    null,
    2,
  );
}
