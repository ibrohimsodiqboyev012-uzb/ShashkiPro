/**
 * Kombinatsion o'yinlar bazasi.
 *
 * Manba: `public/data/games.json` — real rus shashkasi partiyalari. Har bir
 * partiya to'liq (1-yurishdan oxirigacha) saqlanadi. Kombinatsiya boshlanish
 * yurishi zarbalar soni bo'yicha topiladi: 14–29-yurish orasida 3 ta va undan
 * ko'p tosh uriladigan yurish; yetmasa 2 ta tosh.
 */
import type { ArchiveGame } from './types';
import { START_FEN, applyMove, moveNotation, parseFen, parseMove, sqName } from '../engine/rules';

export interface ComboMove {
  from: string;
  to: string;
  captured: string[];
  notation: string;
}

export interface ComboGame {
  id: string;
  name: string;
  white: string;
  black: string;
  date: string;
  moves: ComboMove[];
  /** Kombinatsiya boshlanadigan yurish raqami (1 = birinchi yurish). */
  comboStartMove: number;
  /** Kombinatsiyadagi eng katta zarba (nechta tosh). */
  comboSize: number;
}

/** Yurish yozuvlarini to'liq ro'yxatga aylantiradi. Xato bo'lsa `null`. */
function replay(moves: string[]): ComboMove[] | null {
  let pos = parseFen(START_FEN);
  const out: ComboMove[] = [];
  for (const raw of moves) {
    const move = parseMove(pos, String(raw));
    if (!move) return null;
    out.push({
      from: sqName(move.from),
      to: sqName(move.to),
      captured: move.caps.map(sqName),
      notation: moveNotation(move),
    });
    pos = applyMove(pos, move);
  }
  return out.length ? out : null;
}

/** Kombinatsiya yurishi: 14–29 orasida eng katta zarba. */
function comboIndex(moves: ComboMove[], minCaps: number): { index: number; caps: number } | null {
  let best: { index: number; caps: number } | null = null;
  const end = Math.min(moves.length, 30);
  for (let i = 13; i < end; i++) {
    const caps = moves[i].captured.length;
    if (caps < minCaps) continue;
    if (!best || caps > best.caps) best = { index: i, caps };
  }
  return best;
}

/**
 * Arxivdan kombinatsion o'yinlar: kamida `limit` ta to'liq partiya.
 * Birinchi o'tishda 3+ tosh zarbasi qidiriladi, yetmasa 2+ tosh.
 */
export function findComboGames(games: ArchiveGame[], limit = 15): ComboGame[] {
  const out: ComboGame[] = [];
  const seen = new Set<string>();

  for (const minCaps of [3, 2]) {
    if (out.length >= limit) break;
    for (const game of games) {
      if (out.length >= limit) break;
      if (!game || !game.id || seen.has(game.id)) continue;
      const raw = Array.isArray(game.m) ? game.m.filter((m) => typeof m === 'string') : [];
      if (raw.length < 24) continue;
      const moves = replay(raw);
      if (!moves) continue;
      const found = comboIndex(moves, minCaps);
      if (!found) continue;
      seen.add(game.id);
      out.push({
        id: game.id,
        name: `${game.w} — ${game.b}`,
        white: game.w,
        black: game.b,
        date: game.d,
        moves,
        comboStartMove: found.index + 1,
        comboSize: found.caps,
      });
    }
  }
  return out;
}

/** Nusxalash uchun toza obyekt: nomi, yurishlar, kombinatsiya yurishi. */
export function comboJson(game: ComboGame) {
  return {
    name: game.name,
    moves: game.moves.map((m) => ({
      from: m.from,
      to: m.to,
      captured: m.captured,
      notation: m.notation,
    })),
    comboStartMove: game.comboStartMove,
  };
}
