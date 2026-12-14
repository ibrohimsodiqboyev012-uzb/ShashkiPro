#!/usr/bin/env bun
/**
 * Masalalar bazasini qayta yig'adi: HAR BIR masala tinch yurish bilan boshlanadi
 * va davomi (raqibning majburiy urishi + bizning zarbimiz) bilan beriladi.
 *
 * Qabul shartlari (hammasi qat'iy):
 *   • yurish navbati turgan tomonda urish YO'Q — birinchi yurish hech qachon
 *     tosh olish bo'lmaydi;
 *   • birinchi yurish — haqiqiy partiyadagi tinch yurish;
 *   • shundan keyin raqibning YAGONA qonuniy yurishi bor va u urish;
 *   • bizning javobimiz — yagona eng ko'p urish, kamida 2 tosh;
 *   • sof foyda: biz urgan toshlar − raqib urgan toshlar ≥ 1;
 *   • dvigatel eng kuchli yurish deb aynan shu tinch yurishni tanlaydi;
 *   • boshqa har qanday yurish sezilarli kuchsizroq (yagona javob).
 *
 * `line` = [tinch yurish, raqib urishi, bizning zarb, ...] — to'liq davom.
 *
 * Manba: `data/raw/lidraughts/*.pdn` — lidraughts.org rus shashkasi eksportlari va
 * Plus600 turnir bazasi (plus600.ru, `PDN games` papkasi). Katta baza fayli
 * `zz-plus600-*.pdn` repoga qo'shilmaydi (.gitignore), uni yana yuklab olish mumkin.
 *
 * Ishga tushirish:
 *   bun scripts/refine-puzzles.ts --shard=0/8     (parallel shard)
 *   bun scripts/refine-puzzles.ts --merge         (shardlarni birlashtirish)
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

const DATA = path.resolve('public', 'data');
const RAW = path.resolve('data/raw/lidraughts');
const TMP = path.resolve('.tmp', 'puzzles');
const MAX_PER_LEVEL = 2200; // per shard
const MAX_PER_LEVEL_MERGED = 2000; // per level after merge (up to 8000 in total)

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
  src: { w: string; b: string; elo: number; date: string; event: string; site: string };
}

interface Meta {
  generatedAt: string;
  source: string;
  games: number;
  positions: number;
  puzzles: number;
  puzzlesByLevel: number[];
  openings: number;
  openingPositions: number;
  endgames: number;
  archive: number;
  players: number;
}

const args = new Map(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? '1'] as const;
  }),
);

function levelOf(score: number, caps: number): number {
  if (caps >= 4 || score >= 900) return 4;
  if (caps === 3 || score >= 650) return 3;
  if (caps === 2 && score >= 400) return 2;
  return 1;
}

function themeOf(m2: Move, m3: Move, net: number): string {
  if (net >= 2) return 'Kombinatsiya';
  if (m3.promoted) return 'Damka yasash';
  if (m3.caps.length >= 3) return 'Zarb';
  return 'Qurbonlik';
}

function sameMove(a: Move, b: Move) {
  return a.from === b.from && a.to === b.to && a.caps.length === b.caps.length;
}

/* ------------------------------------------------------------------ merge */

async function merge() {
  const files = (await fs.readdir(TMP)).filter((f) => f.startsWith('shard-') && f.endsWith('.json'));
  const seen = new Set<string>();
  const ready: Puzzle[] = [];

  for (const file of files) {
    const rows = JSON.parse(await fs.readFile(path.join(TMP, file), 'utf8')) as Puzzle[];
    for (const row of rows) {
      if (seen.has(row.fen)) continue;
      seen.add(row.fen);
      const next = { ...row, line: deepen(row) };
      if (!parseLine(next)) continue;
      ready.push(next);
    }
  }

  // Daraja endi qat'iy: eng ko'p tosh uriladigan, davomi eng uzun va bahosi eng
  // baland masalalar 4-darajaga tushadi. Shunday qilib «Grossmeyster» bo'limida
  // haqiqatan eng qiyin kombinatsiyalar qoladi.
  ready.sort((a, b) => difficulty(b) - difficulty(a));
  const byLevel: Puzzle[][] = [[], [], [], []];
  const total = Math.min(ready.length, MAX_PER_LEVEL_MERGED * 4);
  for (let i = 0; i < total; i += 1) {
    const level = 4 - Math.floor(i / MAX_PER_LEVEL_MERGED);
    byLevel[level - 1].push({ ...ready[i], level });
  }

  // ids and final re-check of the forced line
  let n = 0;
  for (let level = 0; level < 4; level += 1) {
    const kept: Puzzle[] = [];
    for (const puzzle of byLevel[level]) {
      const pos = parseLine(puzzle);
      if (!pos) continue;
      n += 1;
      kept.push({ ...puzzle, id: `p${n}`, level: level + 1 });
    }
    await fs.writeFile(
      path.join(DATA, `puzzles-${level + 1}.json`),
      JSON.stringify(kept),
      'utf8',
    );
    byLevel[level] = kept;
  }

  const tactics = byLevel
    .flat()
    .filter((p) => p.caps >= 3)
    .sort((a, b) => b.score - a.score)
    .slice(0, 96);
  await fs.writeFile(path.join(DATA, 'tactics.json'), JSON.stringify(tactics), 'utf8');

  const meta = JSON.parse(await fs.readFile(path.join(DATA, 'meta.json'), 'utf8')) as Meta;
  const corpus = await corpusStats();
  meta.generatedAt = new Date().toISOString();
  meta.puzzles = byLevel.flat().length;
  meta.puzzlesByLevel = byLevel.map((list) => list.length);
  meta.games = corpus.games;
  meta.positions = corpus.positions;
  meta.source =
    'lidraughts.org open game exports (Russian draughts, GameType 25) + Plus600 tournament base, quiet-start combinations';
  await fs.writeFile(path.join(DATA, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');

  console.log(`jami: ${meta.puzzles} (${meta.puzzlesByLevel.join('/')})`);
  console.log(`taktika: ${tactics.length}`);
}

/** Counts the games and positions actually parsed from the raw corpus. */
async function corpusStats(): Promise<{ games: number; positions: number }> {
  const files = (await fs.readdir(RAW)).filter((f) => f.endsWith('.pdn')).sort();
  let games = 0;
  let positions = 0;
  for (const file of files) {
    const text = await fs.readFile(path.join(RAW, file), 'utf8');
    for (const game of splitGames(text)) {
      if (!(game.tags.GameType ?? game.tags.Gametype ?? '25').startsWith('25')) continue;
      if (game.moves.length < 10) continue;
      games += 1;
      positions += game.moves.length;
    }
  }
  return { games, positions };
}

/** Replays the line on the rules engine; returns the final position or null. */
function parseLine(puzzle: Puzzle): Position | null {
  let pos: Position;
  try {
    pos = parseFenCached(puzzle.fen);
  } catch {
    return null;
  }
  const firstLegal = legalMoves(pos);
  if (!firstLegal.length || firstLegal.some((m) => m.caps.length > 0)) return null;
  if (puzzle.line.length < 3) return null;
  for (let i = 0; i < puzzle.line.length; i += 1) {
    const move = legalMoves(pos).find((m) => moveNotation(m) === puzzle.line[i]);
    if (!move) return null;
    if (i === 0 && move.caps.length) return null;
    if (i === 1 && !move.caps.length) return null;
    if (i === 2 && move.caps.length < 2) return null;
    pos = applyMove(pos, move);
  }
  return pos;
}

/**
 * Yechimni davom ettiradi: raqibning majburiy javobi va bizning navbatdagi
 * zarbimiz. Davom uzun bo'lsa, masala oldindan ko'rishni talab qiladi va
 * boshlang'ich o'yinchi uchun oson bo'lmaydi.
 */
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

/**
 * Qiyinlik kaliti: raqibning butun kuchini yutadigan kombinatsiya eng yuqorida
 * turadi, keyin urilgan toshlar soni, davom uzunligi va dvigatel bahosi.
 */
function difficulty(p: Puzzle): number {
  const wipe = p.score >= 5000 ? 1 : 0;
  return wipe * 600 + p.caps * 100 + (p.line.length - 3) * 90 + Math.min(1500, p.score) / 10;
}

const fenCache = new Map<string, Position>();
function parseFenCached(fen: string): Position {
  const hit = fenCache.get(fen);
  if (hit) return hit;
  const pos = parseFen(fen);
  fenCache.set(fen, pos);
  return pos;
}

/* ------------------------------------------------------------------ build */

async function run() {
  const [shardRaw, ofRaw] = (args.get('shard') ?? '0/1').split('/');
  const shard = Number(shardRaw) || 0;
  const of = Math.max(1, Number(ofRaw) || 1);
  await fs.mkdir(TMP, { recursive: true });

  const files = (await fs.readdir(RAW))
    .filter((f) => f.endsWith('.pdn'))
    .sort()
    .filter((_, i) => i % of === shard);

  const games: Array<{ pos: Position; moves: Move[]; tags: Record<string, string>; start: number }> = [];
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
      games.push({ pos: gameStartPosition(game), moves, tags: game.tags, start: 0 });
    }
  }
  games.sort(
    (a, b) =>
      Math.max(Number(b.tags.WhiteElo) || 0, Number(b.tags.BlackElo) || 0) -
      Math.max(Number(a.tags.WhiteElo) || 0, Number(a.tags.BlackElo) || 0),
  );
  console.log(`shard ${shard}/${of}: ${games.length} games`);

  const seen = new Set<string>();
  const out: Puzzle[] = [];
  let candidates = 0;
  let rejected = 0;
  let reused = 0;
  const started = Date.now();

  for (const game of games) {
    let pos = game.pos;
    for (let i = 0; i + 2 < game.moves.length; i += 1) {
      const m1 = game.moves[i];
      const m2 = game.moves[i + 1];
      const m3 = game.moves[i + 2];

      // 1) solver has no capture; the game move is quiet
      if (m1.caps.length) {
        pos = applyMove(pos, m1);
        continue;
      }
      const legal = legalMoves(pos);
      const isQuiet = legal.length > 0 && !legal.some((m) => m.caps.length > 0);
      if (!isQuiet) {
        pos = applyMove(pos, m1);
        continue;
      }

      // 2) opponent is forced into a single capture, then we take back with a chain
      const afterM1 = applyMove(pos, m1);
      const reply = legalMoves(afterM1);
      const afterM2 = applyMove(afterM1, m2);
      const ours = legalMoves(afterM2).filter((m) => m.caps.length > 0);
      const max = ours.length ? Math.max(...ours.map((m) => m.caps.length)) : 0;
      const bests = ours.filter((m) => m.caps.length === max);
      const net = max - m2.caps.length;

      if (
        reply.length !== 1 ||
        !m2.caps.length ||
        !sameMove(reply[0], m2) ||
        max < 2 ||
        bests.length !== 1 ||
        !sameMove(bests[0], m3) ||
        net < 1
      ) {
        pos = applyMove(pos, m1);
        continue;
      }

      const fen = toFen(pos);
      if (seen.has(fen)) {
        reused += 1;
        pos = applyMove(pos, m1);
        continue;
      }
      seen.add(fen);

      candidates += 1;
      const line = [moveNotation(m1), moveNotation(m2), moveNotation(m3)];

      // 3) engine: m1 must be the best move, and clearly better than every other move
      const res = search(pos, { depth: 8, timeMs: 320 });
      const unique = checkUnique(pos, m1, res.score);
      if (!res.move || res.depth < 4 || res.score < 140 || !sameMove(res.move, m1) || !unique) {
        rejected += 1;
        pos = applyMove(pos, m1);
        continue;
      }
      // A shallower, full-budget search must also see a clear win — otherwise
      // the "combination" is only a tempo edge and the puzzle is not honest.
      const confirm = search(pos, { depth: 6, timeMs: 500 });
      if (!confirm.move || confirm.score < 200 || !sameMove(confirm.move, m1)) {
        rejected += 1;
        pos = applyMove(pos, m1);
        continue;
      }

      out.push({
        id: `s${shard}-${out.length + 1}`,
        fen,
        best: line[0],
        line,
        level: levelOf(res.score, max),
        theme: themeOf(m2, m3, net),
        score: Math.round(res.score),
        ply: i,
        caps: max,
        src: {
          w: game.tags.White ?? '?',
          b: game.tags.Black ?? '?',
          elo: Math.max(Number(game.tags.WhiteElo) || 0, Number(game.tags.BlackElo) || 0),
          date: game.tags.Date ?? '',
          event: game.tags.Event ?? '',
          site: game.tags.Site ?? '',
        },
      });
      pos = applyMove(pos, m1);

      if (out.length % 25 === 0) {
        const per = (Date.now() - started) / out.length / 1000;
        console.log(
          `shard ${shard}: ${out.length} kept / ${candidates} tried (${rejected} rejected, ${reused} dup) ${per.toFixed(1)}s each`,
        );
      }
      if (out.length >= MAX_PER_LEVEL) break;
    }
    if (out.length >= MAX_PER_LEVEL) break;
  }

  await fs.writeFile(
    path.join(TMP, `shard-${shard}.json`),
    JSON.stringify(out),
    'utf8',
  );
  console.log(
    `shard ${shard} done: ${out.length} puzzles from ${candidates} candidates in ${((Date.now() - started) / 60000).toFixed(1)} min`,
  );
}

/** Every other legal move must be clearly worse than the quiet move we chose. */
function checkUnique(pos: Position, chosen: Move, bestScore: number): boolean {
  for (const alt of legalMoves(pos)) {
    if (sameMove(alt, chosen)) continue;
    const after = applyMove(pos, alt);
    const res = search(after, { depth: 4, timeMs: 70 });
    if (-res.score >= bestScore - 100) return false;
  }
  return true;
}

if (args.has('merge')) {
  await merge();
} else {
  await run();
}
