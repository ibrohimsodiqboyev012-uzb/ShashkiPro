/**
 * Reels generatori uchun partiya shablonlari.
 *
 * Manba: `public/data/games.json` — lidraughts'dan olingan real rus shashkasi
 * partiyalari (600 ta). Har bir partiya 1-yurishdan boshlanadi. Kombinatsiya
 * boshlanish yurishi zarbalar soni bo'yicha avtomatik topiladi: 14–29-yurish
 * orasida 3 ta va undan ko'p tosh uriladigan yurish.
 */
import type { ArchiveGame } from './types';
import { START_FEN, applyMove, moveNotation, parseFen, parseMove, toFen } from '../engine/rules';

export interface ReelsGame {
  id: string;
  white: string;
  black: string;
  date: string;
  moves: string[];
}

export interface ReelsPly {
  uci: string;
  caps: number;
  promoted: boolean;
}

export interface ReelsReplay {
  moves: ReelsPly[];
  fens: string[];
}

export interface ReelsTemplate extends ReelsGame {
  /** Kombinatsiya boshlanadigan yurish indeksi (0 = birinchi yurish). */
  comboPly: number;
  /** Kombinatsiya boshidagi eng katta zarba. */
  comboSize: number;
}

/** Yurish yozuvlarini pozitsiyalarga aylantiradi. Xato bo'lsa `null`. */
export function replayNotation(moves: string[]): ReelsReplay | null {
  let pos = parseFen(START_FEN);
  const fens = [toFen(pos)];
  const out: ReelsPly[] = [];
  for (const raw of moves) {
    const move = parseMove(pos, String(raw));
    if (!move) return null;
    out.push({ uci: moveNotation(move), caps: move.caps.length, promoted: move.promoted });
    pos = applyMove(pos, move);
    fens.push(toFen(pos));
  }
  return { moves: out, fens };
}

/** Kombinatsiya yurishi: 14–29 orasida eng katta zarba. */
function comboIndex(plies: ReelsPly[], minCaps: number): { index: number; caps: number } | null {
  let best: { index: number; caps: number } | null = null;
  const end = Math.min(plies.length, 30);
  for (let i = 13; i < end; i++) {
    if (plies[i].caps < minCaps) continue;
    if (!best || plies[i].caps > best.caps) best = { index: i, caps: plies[i].caps };
  }
  return best;
}

/**
 * Arxivdan tayyor shablonlar: kamida `limit` ta to'liq partiya.
 * Birinchi o'tishda 3+ tosh zarbasi qidiriladi, yetmasa 2+ tosh.
 */
export function findTemplates(games: ArchiveGame[], limit = 15): ReelsTemplate[] {
  const out: ReelsTemplate[] = [];
  const seen = new Set<string>();

  for (const minCaps of [3, 2]) {
    if (out.length >= limit) break;
    for (const game of games) {
      if (out.length >= limit) break;
      if (!game || !game.id || seen.has(game.id)) continue;
      const moves = Array.isArray(game.m) ? game.m.filter((m) => typeof m === 'string') : [];
      if (moves.length < 24) continue;
      const replay = replayNotation(moves);
      if (!replay) continue;
      const found = comboIndex(replay.moves, minCaps);
      if (!found) continue;
      seen.add(game.id);
      out.push({
        id: game.id,
        white: game.w,
        black: game.b,
        date: game.d,
        moves,
        comboPly: found.index,
        comboSize: found.caps,
      });
    }
  }
  return out;
}

/** Sun'iy partiya: kombinatsiya yurishini qo'lda tanlash uchun. */
export function asTemplate(game: ReelsGame, comboPly: number): ReelsTemplate {
  const replay = replayNotation(game.moves);
  const safe = Math.max(0, Math.min(comboPly, game.moves.length - 2));
  const size = replay?.moves[safe]?.caps ?? 0;
  return { ...game, comboPly: safe, comboSize: size };
}

/** Yurishlar ro'yxatidan birinchi katta zarbani topadi. */
export function detectCombo(moves: string[]): number {
  const replay = replayNotation(moves);
  if (!replay) return 0;
  const found = comboIndex(replay.moves, 3) ?? comboIndex(replay.moves, 2);
  return found?.index ?? Math.max(0, Math.floor(moves.length / 2));
}
