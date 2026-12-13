/**
 * Quiz variantlari (avtomatik yaratilgan).
 *
 * Manba: `bun scripts/gen-puzzle-assets.ts`. Har masalada 1 to'g'ri va
 * 3 chalg'ituvchi yurish bor; hammasi o'sha pozitsiyadagi haqiqiy yurishlar.
 *
 * @typedef {{ options: string[], correct: number }} PuzzlePoll
 */

/** @type {Record<string, PuzzlePoll>} */
export const PUZZLE_POLLS = {
  q01: { correct: 2, options: [
    "d2:b4",
    "d2:h6",
    "d2:a5:d8:h4",
    "d2:a5:d8:h4:f2",
  ] },
  q02: { correct: 3, options: [
    "g5:d8:a5",
    "g5:d8:b6:d4",
    "g5:e7",
    "g5:d8:b6",
  ] },
  q03: { correct: 1, options: [
    "a1:d4",
    "a1:f6:d8",
    "a1:g7",
    "a1:e5",
  ] },
  q04: { correct: 2, options: [
    "b8:d6",
    "b8:g3",
    "b8:f4:h6",
    "b8:e5",
  ] },
  q05: { correct: 1, options: [
    "b8:f4:c1:a3:f8:h6:e3",
    "b8:f4:h6:f8:a3:c1:e3",
    "b8:f4:c1:a3:f8:h6:f4",
    "b8:f4:h6:f8:d6",
  ] },
  q06: { correct: 3, options: [
    "h6:f8:b4",
    "h6:f8:d6",
    "h6:f8:c5:g1",
    "h6:f8:c5:f2",
  ] },
  q07: { correct: 2, options: [
    "h6:e3:a7",
    "h6:d2",
    "h6:e3:b6",
    "h6:c1",
  ] },
  q08: { correct: 2, options: [
    "a7:c5",
    "a7:e3",
    "a7:f2:h4",
    "a7:d4",
  ] },
  q09: { correct: 1, options: [
    "a1:c3",
    "a1:e5:b8",
    "a1:d4",
    "a1:e5",
  ] },
  q10: { correct: 1, options: [
    "d8:b6",
    "d8:a5:c3:g7",
    "d8:g5",
    "d8:a5:c3:h8",
  ] },
  q11: { correct: 2, options: [
    "b8:e5:a1",
    "b8:g3",
    "b8:f4",
    "b8:e5:b2",
  ] },
  q12: { correct: 1, options: [
    "b8:e5:g7",
    "b8:f4",
    "b8:d6",
    "b8:g3",
  ] },
  q13: { correct: 3, options: [
    "b8:e5",
    "d4:b6:d8",
    "b8:d6:b4",
    "d4:b6",
  ] },
  q14: { correct: 1, options: [
    "a7:f2",
    "a7:g1",
    "a7:e3:g5:e7",
    "a7:e3:g5",
  ] },
  q15: { correct: 1, options: [
    "h8:e5:c7",
    "h8:c3",
    "h8:c3:a1",
    "h8:d4",
  ] },
  q16: { correct: 1, options: [
    "a1:e5",
    "a1:h8",
    "a1:f6:d8",
    "a1:g7",
  ] },
  q17: { correct: 3, options: [
    "b8:e5:a1",
    "b8:e5:b2",
    "b8:f4",
    "d2:b4",
  ] },
  q18: { correct: 2, options: [
    "g3-f4",
    "c1-b2",
    "c5-d6",
    "c1-d2",
  ] },
  q19: { correct: 1, options: [
    "g1-f2",
    "h4-g5",
    "c1-b2",
    "c1-d2",
  ] },
  q20: { correct: 3, options: [
    "a5-b4",
    "c1-d2",
    "e3-d4",
    "e3-f4",
  ] },
  q21: { correct: 2, options: [
    "h8:e5",
    "h8:a1",
    "h8:c3",
    "h8:b2",
  ] },
  q22: { correct: 2, options: [
    "a1:d4",
    "a1:f6",
    "a1:c3",
    "a1:e5",
  ] },
  q23: { correct: 1, options: [
    "e1:c3",
    "d4:f6",
    "c1:e3",
    "d4:f6:h8",
  ] },
  q24: { correct: 3, options: [
    "h2:b8",
    "h2:d6",
    "h2:c7",
    "h2:e5",
  ] },
  q25: { correct: 1, options: [
    "h6:f8:d6:f4:h2",
    "h6:f8:d6:f4",
    "h6:f8:c5",
    "h6:f8:b4",
  ] },
  q26: { correct: 1, options: [
    "h8:c3:a1",
    "c1:a3",
    "c1:a3:c5",
    "h8:d4:a1",
  ] },
  q27: { correct: 2, options: [
    "a3:d6",
    "a3:c5",
    "f4:h6",
    "a3:e7:h4",
  ] },
  q28: { correct: 3, options: [
    "h2:c7",
    "h2:f4:h6",
    "h2:b8",
    "f2:h4",
  ] },
  q29: { correct: 2, options: [
    "c1-d2",
    "a3-b4",
    "f4-e5",
    "f4-g5",
  ] },
  q30: { correct: 2, options: [
    "c1-b2",
    "a5-b6",
    "g3-f4",
    "c1-d2",
  ] },
};
