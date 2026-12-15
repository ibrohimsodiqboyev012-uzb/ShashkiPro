#!/usr/bin/env bun
/**
 * O'yinlar bazasidan qiyin kombinatsiyalarni qazib oladi (2+ tosh qurbonlik).
 *
 * Uch oila:
 *   sac2      — tinch yurish, raqibning urishi (2+ tosh), bizning yagona eng
 *               kuchli zarbimiz (3+ tosh);
 *   multi     — tinch yurish, raqib urishi, yana tinch qurbonlik, raqibning
 *               majburiy urishi, bizning zarbimiz (jami qurbonlik 2+);
 *   capchoice — urish majburiy bo'lgan holatda bir necha zarb yo'li bor, faqat
 *               bittasi yutadi; davomi majburiy urish va bizning zarbimiz.
 *
 * Har bir nomzod dvigatel bilan tekshiriladi: bizning yurish eng kuchli va
 * boshqa har qanday yurishdan sezilarli ustun.
 *
 * Ishga tushirish:
 *   bun scripts/mine-hard.ts --shard=0/8
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  type Move,
  type Position,
  applyMove,
  legalMoves,
  moveNotation,
  parseFen,
  parseMove,
  toFen,
} from '../src/engine/rules';
import { splitGames, gameStartPosition } from '../src/engine/pdn';
import { search } from '../src/engine/ai';

const RAW = path.resolve('data', 'raw', 'lidraughts');
const TMP = path.resolve('.tmp', 'hard');

interface Puzzle {
  id: string;
  fen: string;
  best: string;
  line: string[];
  level: number;
  theme: string;
  score: number;
  ply: number;
  caps: number;
  kind?: string;
  src: { w: string; b: string; elo: number; date: string; event: string; site: string };
}

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? '1'] as const;
  }),
);

const same = (a: Move, b: Move) => moveNotation(a) === moveNotation(b);

function checkUnique(pos: Position, chosen: Move, bestScore: number): boolean {
  for (const alt of legalMoves(pos)) {
    if (same(alt, chosen)) continue;
    const after = applyMove(pos, alt);
    const res = search(after, { depth: 4, timeMs: 70 });
    if (-res.score >= bestScore - 100) return false;
  }
  return true;
}

function parseLine(puzzle: Puzzle): Position | null {
  let pos: Position;
  try {
    pos = parseFen(puzzle.fen);
  } catch {
    return null;
  }
  for (const token of puzzle.line) {
    const move = legalMoves(pos).find((m) => moveNotation(m) === token);
    if (!move) return null;
    pos = applyMove(pos, move);
  }
  return pos;
}

/** Davomni uzaytiradi: majburiy raqib urishi + bizning yagona zarbimiz. */
function deepen(puzzle: Puzzle): string[] {
  const line = [...puzzle.line];
  let pos = parseLine(puzzle);
  if (!pos) return line;
  for (let round = 0; round < 2; round += 1) {
    const moves = legalMoves(pos);
    if (moves.length !== 1 || !moves[0].caps.length) break;
    const reply = moves[0];
    const after = applyMove(pos, reply);
    const ours = legalMoves(after).filter((m) => m.caps.length > 0);
    if (!ours.length) break;
    const max = Math.max(...ours.map((m) => m.caps.length));
    const bests = ours.filter((m) => m.caps.length === max);
    if (max < 2 || bests.length !== 1) break;
    line.push(moveNotation(reply), moveNotation(bests[0]));
    pos = applyMove(after, bests[0]);
  }
  return line;
}

async function main() {
  const [shardRaw, ofRaw] = (args.get('shard') ?? '0/1').split('/');
  const shard = Number(shardRaw) || 0;
  const of = Math.max(1, Number(ofRaw) || 1);
  await fs.mkdir(TMP, { recursive: true });

  // Fayllarni hajmi bo'yicha teng shardlarga taqsimlaymiz.
  const allFiles = (await fs.readdir(RAW)).filter((f) => f.endsWith('.pdn')).sort();
  const sized = await Promise.all(
    allFiles.map(async (f) => ({ f, size: (await fs.stat(path.join(RAW, f))).size })),
  );
  const buckets: Array<{ size: number; files: string[] }> = Array.from({ length: of }, () => ({ size: 0, files: [] }));
  for (const { f, size } of sized.sort((a, b) => b.size - a.size)) {
    const target = buckets.reduce((a, b) => (a.size <= b.size ? a : b));
    target.files.push(f);
    target.size += size;
  }
  const files = buckets[shard].files;

  const games: Array<{ start: Position; moves: Move[]; tags: Record<string, string> }> = [];
  for (const file of files) {
    let text = '';
    try {
      text = await fs.readFile(path.join(RAW, file), 'utf8');
    } catch {
      continue;
    }
    for (const game of splitGames(text)) {
      if (!(game.tags.GameType ?? '25').startsWith('25')) continue;
      let pos = gameStartPosition(game);
      const moves: Move[] = [];
      let ok = true;
      for (const token of game.moves) {
        const move = legalMoves(pos).find((m) => moveNotation(m) === token) ?? parseMove(pos, token);
        if (!move) {
          ok = false;
          break;
        }
        moves.push(move);
        pos = applyMove(pos, move);
      }
      if (!ok || moves.length < 10) continue;
      games.push({ start: gameStartPosition(game), moves, tags: game.tags });
    }
  }
  console.log(`shard ${shard}/${of}: ${games.length} games (${files.length} files)`);

  const seen = new Set<string>();
  const out: Puzzle[] = [];
  const skip: Record<string, number> = {};
  const bump = (why: string) => {
    skip[why] = (skip[why] ?? 0) + 1;
  };
  const started = Date.now();

  const tryAccept = (
    pos: Position,
    m1: Move,
    line0: string[],
    kind: string,
    caps: number,
    tags: Record<string, string>,
    ply: number,
  ) => {
    const fen = toFen(pos);
    if (seen.has(fen)) return;
    seen.add(fen);
    const res = search(pos, { depth: 8, timeMs: 320 });
    if (!res.move || res.depth < 4 || res.score < 140 || !same(res.move, m1)) {
      bump('dvigatel boshqa yurish');
      return;
    }
    if (!checkUnique(pos, m1, res.score)) {
      bump('yagona emas');
      return;
    }
    const confirm = search(pos, { depth: 6, timeMs: 500 });
    if (!confirm.move || confirm.score < 150 || !same(confirm.move, m1)) {
      bump('tasdiqlanmadi');
      return;
    }
    const puzzle: Puzzle = {
      id: 'h',
      fen,
      best: line0[0],
      line: line0,
      level: 4,
      theme: kind === 'capchoice' ? 'Zarb tanlash' : 'Qurbonlik kombinatsiyasi',
      score: Math.round(res.score),
      ply,
      caps,
      kind,
      src: {
        w: tags.White ?? '?',
        b: tags.Black ?? '?',
        elo: Math.max(Number(tags.WhiteElo) || 0, Number(tags.BlackElo) || 0),
        date: tags.Date ?? '',
        event: tags.Event ?? '',
        site: tags.Site ?? '',
      },
    };
    puzzle.line = deepen(puzzle);
    out.push(puzzle);
  };

  for (const game of games) {
    const { moves, tags } = game;
    let pos = game.start;
    for (let i = 0; i + 2 < moves.length; i += 1) {
      const m1 = moves[i];
      const m2 = moves[i + 1];
      const m3 = moves[i + 2];
      const legal = legalMoves(pos);

      if (legal.length) {
        const quietStart = !legal.some((m) => m.caps.length > 0);

        if (quietStart && !m1.caps.length) {
          // ---- sac2: tinch, raqib 2+ tosh oladi, biz 3+ tosh olamiz
          if (m2.caps.length >= 2) {
            const afterM1 = applyMove(pos, m1);
            const afterM2 = applyMove(afterM1, m2);
            const ours = legalMoves(afterM2).filter((m) => m.caps.length > 0);
            const max = ours.length ? Math.max(...ours.map((m) => m.caps.length)) : 0;
            const bests = ours.filter((m) => m.caps.length === max);
            if (max >= 3 && bests.length === 1 && same(bests[0], m3) && max - m2.caps.length >= 1) {
              tryAccept(pos, m1, [moveNotation(m1), moveNotation(m2), moveNotation(m3)], 'sac2', max, tags, i);
            } else bump('sac2 tuzilmasi');
          }

          // ---- multi: tinch, raqib urishi, yana tinch qurbonlik, majburiy urish, zarb
          if (i + 4 < moves.length && m2.caps.length >= 1) {
            const m4 = moves[i + 3];
            const m5 = moves[i + 4];
            const a2 = applyMove(applyMove(pos, m1), m2);
            const leg3 = legalMoves(a2);
            if (leg3.length && !leg3.some((m) => m.caps.length > 0) && !m3.caps.length) {
              const a3 = applyMove(a2, m3);
              const rep4 = legalMoves(a3);
              if (rep4.length === 1 && same(rep4[0], m4) && m4.caps.length >= 1) {
                const a4 = applyMove(a3, m4);
                const ours = legalMoves(a4).filter((m) => m.caps.length > 0);
                const max = ours.length ? Math.max(...ours.map((m) => m.caps.length)) : 0;
                const bests = ours.filter((m) => m.caps.length === max);
                const sac = m2.caps.length + m4.caps.length;
                if (max >= 2 && bests.length === 1 && same(bests[0], m5) && sac >= 2 && max - sac >= 1) {
                  tryAccept(pos, m1, [m1, m2, m3, m4, m5].map((m) => moveNotation(m)), 'multi', max, tags, i);
                } else bump('multi tuzilmasi');
              } else bump('multi tuzilmasi');
            }
          }
          // ---- multi2: xuddi multi, lekin raqibning ikkinchi javobi majburiy emas
          if (i + 4 < moves.length && m2.caps.length >= 1) {
            const m4 = moves[i + 3];
            const m5 = moves[i + 4];
            const a2 = applyMove(applyMove(pos, m1), m2);
            const leg3 = legalMoves(a2);
            if (leg3.length && !leg3.some((m) => m.caps.length > 0) && !m3.caps.length && m4.caps.length >= 1) {
              const a3 = applyMove(a2, m3);
              const a4 = applyMove(a3, m4);
              const ours = legalMoves(a4).filter((m) => m.caps.length > 0);
              const max = ours.length ? Math.max(...ours.map((m) => m.caps.length)) : 0;
              const bests = ours.filter((m) => m.caps.length === max);
              const sac = m2.caps.length + m4.caps.length;
              if (max >= 2 && bests.length === 1 && same(bests[0], m5) && sac >= 2 && max - sac >= 1) {
                tryAccept(pos, m1, [m1, m2, m3, m4, m5].map((m) => moveNotation(m)), 'multi', max, tags, i);
              }
            }
          }
        }

        // ---- capchoice: urish majburiy, bir necha zarb yo'li, faqat biri yutadi
        if (!quietStart && m1.caps.length > 0 && m2.caps.length >= 1) {
          const distinct = new Set(legal.map((m) => moveNotation(m)));
          const chosen = legal.filter((m) => same(m, m1));
          if (distinct.size >= 2 && chosen.length === 1) {
            const a1 = applyMove(pos, m1);
            const rep = legalMoves(a1);
            if (rep.some((m) => same(m, m2))) {
              const a2 = applyMove(a1, m2);
              const ours = legalMoves(a2).filter((m) => m.caps.length > 0);
              const max = ours.length ? Math.max(...ours.map((m) => m.caps.length)) : 0;
              const bests = ours.filter((m) => m.caps.length === max);
              if (max >= 2 && bests.length === 1 && same(bests[0], m3) && m1.caps.length + max - m2.caps.length >= 2) {
                tryAccept(
                  pos,
                  m1,
                  [moveNotation(m1), moveNotation(m2), moveNotation(m3)],
                  'capchoice',
                  Math.max(m1.caps.length, max),
                  tags,
                  i,
                );
              }
            }
          }
        }
      }

      pos = applyMove(pos, m1);
      if (out.length > 0 && out.length % 20 === 0 && i % 10 === 0) {
        const per = (Date.now() - started) / out.length / 1000;
        console.log(`shard ${shard}: ${out.length} kept (${out.length} / ${seen.size} tried, ${per.toFixed(2)}s each)`);
      }
    }
  }

  await fs.writeFile(path.join(TMP, `shard-${shard}.json`), JSON.stringify(out), 'utf8');
  console.log(`shard ${shard} done: ${out.length} kept in ${((Date.now() - started) / 60000).toFixed(1)} min`);
  console.log('skip:', skip);
}

await main();
