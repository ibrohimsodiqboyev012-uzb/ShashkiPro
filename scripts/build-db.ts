/*
 * Builds the training database from the downloaded real PDN corpus:
 *   - validates every game with the rules engine
 *   - opening tree + classic openings (curated, verified move by move)
 *   - thousands of puzzles, each verified by an alpha-beta search
 *   - endgame studies taken from real games
 * Run: bun scripts/build-db.ts [--target 7000] [--quick]
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  type Move,
  type Position,
  applyMove,
  legalMoves,
  materialBalance,
  moveNotation,
  parseFen,
  parseMove,
  pieceCount,
  positionKey,
  startPosition,
  toFen,
} from '../src/engine/rules';
import { type PdnGame, gameStartPosition, splitGames } from '../src/engine/pdn';
import { search } from '../src/engine/ai';

const OUT = path.resolve('public/data');
const RAW = path.resolve('data/raw');
const TARGET = Number(process.argv.find((a) => a.startsWith('--target='))?.split('=')[1] ?? 7000);
const QUICK = process.argv.includes('--quick');

interface GameRec {
  id: string;
  white: string;
  black: string;
  whiteElo: number;
  blackElo: number;
  date: string;
  event: string;
  site: string;
  result: string;
  moves: string[];
  fens: string[];
  standard: boolean;
}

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

const log = (...args: unknown[]) => console.log(...args);

async function corpusFiles(): Promise<string[]> {
  const files: string[] = [];
  try {
    for (const f of await fs.readdir(path.join(RAW, 'lidraughts'))) {
      if (f.endsWith('.pdn')) files.push(path.join(RAW, 'lidraughts', f));
    }
  } catch {}
  try {
    for (const f of await fs.readdir(RAW)) if (f.endsWith('.pdn')) files.push(path.join(RAW, f));
  } catch {}
  return files;
}

function gameId(g: PdnGame) {
  return `${g.tags.White}|${g.tags.Black}|${g.tags.Date}|${g.moves.length}|${g.moves.slice(0, 6).join(' ')}`;
}

async function loadGames() {
  const files = await corpusFiles();
  const seen = new Set<string>();
  const games: GameRec[] = [];
  let rejected = 0;
  let totalPositions = 0;
  const errors: string[] = [];

  for (const file of files) {
    let text = '';
    try {
      text = await fs.readFile(file, 'utf8');
    } catch {
      continue;
    }
    for (const game of splitGames(text)) {
      const gt = game.tags.GameType ?? '25';
      if (!gt.startsWith('25')) continue;
      const id = gameId(game);
      if (seen.has(id)) continue;
      seen.add(id);

      let pos = gameStartPosition(game);
      let ok = true;
      const moves: string[] = [];
      const fens: string[] = [toFen(pos)];
      for (const text of game.moves) {
        const move = parseMove(pos, text);
        if (!move) {
          ok = false;
          if (errors.length < 5) errors.push(`${path.basename(file)}: "${text}" in ${game.tags.White}-${game.tags.Black}`);
          break;
        }
        moves.push(moveNotation(move));
        pos = applyMove(pos, move);
        fens.push(toFen(pos));
      }
      if (!ok || moves.length < 10) {
        rejected++;
        continue;
      }
      totalPositions += fens.length;
      games.push({
        id,
        white: game.tags.White ?? '?',
        black: game.tags.Black ?? '?',
        whiteElo: Number(game.tags.WhiteElo ?? 0) || 0,
        blackElo: Number(game.tags.BlackElo ?? 0) || 0,
        date: game.tags.Date ?? '',
        event: game.tags.Event ?? '',
        site: game.tags.Site ?? '',
        result: game.tags.Result ?? '*',
        moves,
        fens,
        standard: positionKey(gameStartPosition(game)) === positionKey(startPosition()),
      });
    }
  }
  log(`corpus: ${games.length} valid Russian games, ${rejected} rejected, ${totalPositions} positions`);
  if (errors.length) log('sample rejects:\n  ' + errors.join('\n  '));
  return games;
}

/* ------------------------------------------------------------------ puzzles */

function fenAt(g: GameRec, ply: number): Position {
  // fens are stored as canonical FEN strings, re-parsed when needed
  const fen = g.fens[ply];
  // dynamic import to avoid a cycle in the import list above
  return parseFenCached(fen);
}

const fenCache = new Map<string, Position>();
function parseFenCached(fen: string): Position {
  const hit = fenCache.get(fen);
  if (hit) return hit;
  const pos = parseFen(fen);
  fenCache.set(fen, pos);
  return pos;
}

function themeOf(pos: Position, best: Move, caps: number, score: number) {
  const moverMaterial = materialBalance(pos) * (pos.turn === 1 ? 1 : -1);
  if (moverMaterial < 0) return 'Tuzoq';
  if (caps >= 3) return 'Zarb';
  if (caps >= 2) return 'G‘alvir';
  if (best.promoted) return 'Damka yasash';
  if (score >= 1400) return 'Kombinatsiya';
  return 'Aniq yurish';
}

function levelOf(score: number, caps: number) {
  if (caps >= 4 || score >= 950) return 4;
  if (caps >= 3 || score >= 600) return 3;
  if (caps >= 2 || score >= 350) return 2;
  return 1;
}

async function buildPuzzles(games: GameRec[]) {
  const puzzles: Puzzle[] = [];
  const used = new Set<string>();
  const maxPuzzles = TARGET;
  let evaluated = 0;
  let accepted = 0;
  const depth = QUICK ? 4 : 6;
  const started = Date.now();
  // balanced tiers: every difficulty gets a real pool of its own
  const quota = Math.ceil(maxPuzzles / 4);
  const counts = [0, 0, 0, 0];
  const atQuota = (level: number) => counts[level - 1] >= quota;
  const register = (level: number) => {
    counts[level - 1]++;
  };

  // Higher rated games first: their moves are more instructive.
  const ordered = [...games].sort(
    (a, b) => Math.max(b.whiteElo, b.blackElo) - Math.max(a.whiteElo, a.blackElo),
  );

  // Pass 1 - real shots. A multi-capture played in a real game whose net
  // material gain survives the opponent's best reply is a genuine puzzle and
  // needs no search: the rules engine proves it.
  for (const game of ordered) {
    if (puzzles.length >= maxPuzzles) break;
    let pos = parseFen(game.fens[0]);
    for (let i = 0; i < game.moves.length; i++) {
      const move = parseMove(pos, game.moves[i]);
      if (!move) break;
      const key = game.fens[i];
      if (move.caps.length >= 2 && !used.has(key) && puzzles.length < maxPuzzles) {
        const after = applyMove(pos, move);
        const replies = legalMoves(after);
        const bestReply = replies.reduce((mx, m) => Math.max(mx, m.caps.length), 0);
        const net = move.caps.length - bestReply;
        // Only a shot that the engine also confirms is a puzzle.
        if (net >= 1) {
          evaluated++;
          const check = search(pos, { depth: 6, timeMs: 500 });
          if (check.move && check.score >= 220) {
            const capsCount = check.move.caps.length;
            const level = levelOf(check.score, capsCount);
            if (!atQuota(level)) {
              const line = [moveNotation(check.move)];
              if (check.pv[1]) line.push(moveNotation(check.pv[1]));
              puzzles.push({
                id: `p${puzzles.length + 1}`,
                fen: key,
                best: line[0],
                line,
                level,
                theme: themeOf(pos, check.move, capsCount, check.score),
                score: Math.round(check.score),
                ply: i,
                caps: capsCount,
                src: {
                  w: game.white,
                  b: game.black,
                  elo: Math.max(game.whiteElo, game.blackElo),
                  date: game.date,
                  event: game.event,
                  site: game.site,
                },
              });
              register(level);
              used.add(key);
            }
          }
        }
      }
      pos = applyMove(pos, move);
    }
  }
  log(`real shots: ${puzzles.length} puzzles from played multi-captures (${counts.join('/')})`);

  for (const game of ordered) {
    if (puzzles.length >= maxPuzzles) break;
    const plies = game.fens.length - 1;
    const from = 4;
    const to = Math.max(from + 1, plies - 3);
    const step = 2;
    let lastAccepted = -99;
    for (let ply = from; ply < to; ply += step) {
      if (puzzles.length >= maxPuzzles) break;
      if (ply - lastAccepted < 5) continue;
      const key = game.fens[ply];
      if (used.has(key)) continue;
      const pos = fenAt(game, ply);
      const moves = legalMoves(pos);
      if (!moves.length) continue;
      const hasCapture = moves.some((m) => m.caps.length > 0);
      const balance = materialBalance(pos) * (pos.turn === 1 ? 1 : -1);
      // Only positions with a real chance of a decisive continuation.
      if (!hasCapture && balance < 150) continue;

      evaluated++;
      const result = search(pos, { depth, timeMs: 700 });
      if (!result.move) continue;
      if (result.score < 220) continue;
      const caps = result.move.caps.length;
      const pvMoves = result.pv.length >= 2 ? result.pv.slice(0, Math.min(4, result.pv.length)) : [result.move];

      // replay the principal variation so the puzzle line is legal for sure
      let linePos = pos;
      const line: string[] = [];
      for (const m of pvMoves) {
        const legal = parseMove(linePos, moveNotation(m));
        if (!legal) break;
        line.push(moveNotation(m));
        linePos = applyMove(linePos, legal);
      }
      if (!line.length) continue;

      const level = levelOf(result.score, caps);
      if (atQuota(level)) continue;
      const id = `p${puzzles.length + 1}`;
      const puzzle: Puzzle = {
        id,
        fen: game.fens[ply],
        best: line[0],
        line,
        level,
        theme: themeOf(pos, result.move, caps, result.score),
        score: Math.round(result.score),
        ply,
        caps,
        src: {
          w: game.white,
          b: game.black,
          elo: Math.max(game.whiteElo, game.blackElo),
          date: game.date,
          event: game.event,
          site: game.site,
        },
      };
      puzzles.push(puzzle);
      register(level);
      used.add(key);
      lastAccepted = ply;
      accepted++;
      if (puzzles.length % 250 === 0) {
        const rate = accepted / Math.max(1, evaluated);
        const per = (Date.now() - started) / accepted;
        log(`  ${puzzles.length} puzzles | evaluated ${evaluated} (${(rate * 100).toFixed(0)}% accepted) | ${per.toFixed(0)} ms each`);
      }
    }
  }
  // Pass 3 - fill the target from whatever positions remain, without quotas.
  for (const game of ordered) {
    if (puzzles.length >= maxPuzzles) break;
    const plies = game.fens.length - 1;
    let lastAccepted = -99;
    for (let ply = 4; ply < Math.max(5, plies - 3); ply += 1) {
      if (puzzles.length >= maxPuzzles) break;
      if (ply - lastAccepted < 4) continue;
      const key = game.fens[ply];
      if (used.has(key)) continue;
      const pos = fenAt(game, ply);
      const moves = legalMoves(pos);
      if (!moves.length) continue;
      const hasCapture = moves.some((m) => m.caps.length > 0);
      const balance = materialBalance(pos) * (pos.turn === 1 ? 1 : -1);
      if (!hasCapture && balance < 120) continue;
      evaluated++;
      const result = search(pos, { depth, timeMs: 600 });
      if (!result.move || result.score < 220) continue;
      const caps = result.move.caps.length;
      const line: string[] = [];
      let linePos = pos;
      for (const m of result.pv.slice(0, 3)) {
        const legal = parseMove(linePos, moveNotation(m));
        if (!legal) break;
        line.push(moveNotation(legal));
        linePos = applyMove(linePos, legal);
      }
      if (!line.length) continue;
      const level = levelOf(result.score, caps);
      puzzles.push({
        id: `p${puzzles.length + 1}`,
        fen: key,
        best: line[0],
        line,
        level,
        theme: themeOf(pos, result.move, caps, result.score),
        score: Math.round(result.score),
        ply,
        caps,
        src: {
          w: game.white,
          b: game.black,
          elo: Math.max(game.whiteElo, game.blackElo),
          date: game.date,
          event: game.event,
          site: game.site,
        },
      });
      register(level);
      used.add(key);
      lastAccepted = ply;
      accepted++;
    }
  }

  log(`puzzles: ${puzzles.length} verified from ${evaluated} candidate positions in ${((Date.now() - started) / 1000).toFixed(0)}s (levels ${counts.join('/')})`);
  return puzzles;
}

/**
 * Keeps only positions with a mandatory capture and exactly one maximum
 * capture. The solution then has one clear answer, so the UI never accepts
 * an alternative move.
 */
function strictPuzzles(puzzles: Puzzle[]): Puzzle[] {
  const kept: Puzzle[] = [];
  for (const puzzle of puzzles) {
    const pos = parseFen(puzzle.fen);
    const captures = legalMoves(pos).filter((m) => m.caps.length > 0);
    if (!captures.length) continue;
    const max = Math.max(...captures.map((m) => m.caps.length));
    const bests = captures.filter((m) => m.caps.length === max);
    if (bests.length !== 1) continue;
    const best = moveNotation(bests[0]);
    if (puzzle.best !== best) continue;
    kept.push({ ...puzzle, best, line: [best], caps: max });
  }
  log(`strict puzzles: ${kept.length}/${puzzles.length} have one maximum capture`);
  return kept;
}

/* ----------------------------------------------------------------- openings */

interface ClassicOpening {
  id: string;
  name: string;
  uz: string;
  moves: string;
  idea: string;
}

async function buildOpenings(games: GameRec[], puzzles: Puzzle[]) {
  const raw = JSON.parse(await fs.readFile(path.resolve('data/openings-classic.json'), 'utf8')) as ClassicOpening[];
  const classic: Array<ClassicOpening & { fen: string; cover: number; valid: boolean; plies: number }> = [];
  const invalid: string[] = [];

  for (const op of raw) {
    let pos = startPosition();
    let ok = true;
    const plies: string[] = [];
    for (const token of op.moves.split(/\s+/)) {
      const move = parseMove(pos, token);
      if (!move) {
        ok = false;
        invalid.push(`${op.name}: "${token}"`);
        break;
      }
      plies.push(moveNotation(move));
      pos = applyMove(pos, move);
    }
    if (!ok) continue;
    classic.push({ ...op, moves: plies.join(' '), fen: toFen(pos), cover: 0, valid: true, plies: plies.length });
  }
  log(`classic openings: ${classic.length}/${raw.length} verified, ${invalid.length} invalid`);
  if (invalid.length) log('  invalid: ' + invalid.join('; '));

  // opening tree from real games (first 12 plies)
  const nodes = new Map<
    string,
    { fen: string; games: number; moves: Record<string, { n: number; w: number; d: number; b: number; fen: string }> }
  >();
  const MAX_PLY = 12;
  for (const game of games) {
    if (!game.standard) continue;
    let pos = startPosition();
    for (let i = 0; i < Math.min(MAX_PLY, game.moves.length); i++) {
      const key = positionKey(pos);
      let node = nodes.get(key);
      if (!node) {
        node = { fen: toFen(pos), games: 0, moves: {} };
        nodes.set(key, node);
      }
      node.games++;
      const move = parseMove(pos, game.moves[i]);
      if (!move) break;
      const notation = moveNotation(move);
      const entry = (node.moves[notation] ??= { n: 0, w: 0, d: 0, b: 0, fen: '' });
      entry.n++;
      if (game.result === '2-0' || game.result === '1-0') entry.w++;
      else if (game.result === '0-2' || game.result === '0-1') entry.b++;
      else entry.d++;
      pos = applyMove(pos, move);
      entry.fen = toFen(pos);
      if (i === Math.min(MAX_PLY, game.moves.length) - 1) {
        const leaf = nodes.get(positionKey(pos));
        if (!leaf) nodes.set(positionKey(pos), { fen: toFen(pos), games: 0, moves: {} });
      }
    }
  }
  // count real games per classic opening
  for (const op of classic) {
    const prefix = op.moves.split(/\s+/);
    let cover = 0;
    for (const game of games) {
      if (game.moves.length < prefix.length) continue;
      if (prefix.every((m, i) => game.moves[i] === m)) cover++;
    }
    op.cover = cover;
  }

  const tree = Object.fromEntries(
    [...nodes.entries()].filter(([, n]) => n.games >= 1).map(([k, n]) => [k, n]),
  );
  log(`opening tree: ${Object.keys(tree).length} real positions`);

  const tactics = puzzles
    .filter((p) => p.caps >= 2 && p.score >= 700)
    .sort((a, b) => b.score - a.score)
    .slice(0, 96);

  return { classic, tree, tactics };
}

/* --------------------------------------------------------------- endgames */

const CLASSIC_STUDIES = [
  {
    title: 'Petrov uchburchagi',
    fen: 'W:WKc3,Kd6,Ke3:BKd8',
    note:
      'Uch damka bitta damkani yutadi: avval a1–h8 «katta yo‘l» ushlanadi, keyin d6 va e3 da «kruk», so‘ngra c3–d6–e3 uchburchagi quriladi. Bu usul 1591-yilda Monte ro va 1827-yilda A. Petrov tomonidan ta’riflangan.',
  },
  {
    title: 'Katta yo‘l (a1–h8)',
    fen: 'W:WKa1,WKc3,WKe3:BKh4',
    note:
      'a1–h8 diagonali — «katta yo‘l». Uch damkadan biri doim shu yo‘lda turishi kerak: raqib damkasi markaziy diagonallarga chiqa olmaydi.',
  },
  {
    title: 'Gonyayev kruki',
    fen: 'W:WKb4,WKc3,WKe3:BKe7',
    note:
      'b4–c3–e3 (yoki e7–f6–f4) — «kruk»: uch damka bitta damkaning chiqish yo‘llarini to‘sadi va uni burchakka siqib chiqaradi.',
  },
];

async function buildEndgames(games: GameRec[]) {
  const studies: Array<{
    id: string;
    title: string;
    fen: string;
    line: string;
    note: string;
    src: string;
    score: number;
    pieces: number;
  }> = [];
  const seen = new Set<string>();
  const candidates: Array<{ game: GameRec; ply: number; pieces: number }> = [];

  // Published classic techniques, shown with the engine's own line.
  for (const classic of CLASSIC_STUDIES) {
    const pos = parseFen(classic.fen);
    const result = search(pos, { depth: 7, timeMs: 900 });
    const line: string[] = [];
    let linePos = pos;
    for (const m of result.pv.slice(0, 6)) {
      const legal = parseMove(linePos, moveNotation(m));
      if (!legal) break;
      line.push(moveNotation(legal));
      linePos = applyMove(linePos, legal);
    }
    studies.push({
      id: `c${studies.length + 1}`,
      title: classic.title,
      fen: toFen(pos),
      line: line.join(' '),
      note: classic.note,
      src: 'Klassik nazariya (Monte ro, A. Petrov)',
      score: Math.round(result.score),
      pieces: pieceCount(pos, 1).total + pieceCount(pos, -1).total,
    });
    seen.add(positionKey(pos));
  }

  for (const game of games) {
    for (let ply = Math.max(5, game.fens.length - 26); ply < game.fens.length - 1; ply++) {
      const pos = fenAt(game, ply);
      const w = pieceCount(pos, 1);
      const b = pieceCount(pos, -1);
      const pieces = w.total + b.total;
      if (pieces > 8 || pieces < 4) continue;
      if (Math.abs(w.total - b.total) > 2) continue;
      candidates.push({ game, ply, pieces });
      break;
    }
  }
  candidates.sort((a, b) => a.pieces - b.pieces);
  for (const cand of candidates) {
    if (studies.length >= 27) break;
    const pos = fenAt(cand.game, cand.ply);
    const key = positionKey(pos);
    if (seen.has(key)) continue;
    const result = search(pos, { depth: 7, timeMs: 900 });
    if (!result.move || Math.abs(result.score) < 200) continue;
    seen.add(key);
    const line: string[] = [];
    let linePos = pos;
    for (const m of result.pv.slice(0, 4)) {
      const legal = parseMove(linePos, moveNotation(m));
      if (!legal) break;
      line.push(moveNotation(legal));
      linePos = applyMove(linePos, legal);
    }
    const w = pieceCount(pos, 1);
    const b = pieceCount(pos, -1);
    studies.push({
      id: `e${studies.length + 1}`,
      title: `${w.kings ? w.kings + ' damka ' : ''}${w.men ? w.men + ' tosh' : ''} — ${b.kings ? b.kings + ' damka ' : ''}${b.men ? b.men + ' tosh' : ''}`.trim(),
      fen: toFen(pos),
      line: line.join(' '),
      note:
        result.score > 0
          ? 'Oq yutadi: damkani markazga olib chiqib, yakka toshni burchakka siqib borish kerak.'
          : 'Qora yutadi: damka faolligi hal qiluvchi omil.',
      src: `${cand.game.white} — ${cand.game.black}, ${cand.game.date}`,
      score: Math.round(result.score),
      pieces: cand.pieces,
    });
  }
  log(`endgame studies: ${studies.length}`);
  return studies;
}

/* -------------------------------------------------------------------- main */

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  const games = await loadGames();
  if (!games.length) throw new Error('no corpus: run npm run fetch:pdn first');

  const puzzles = strictPuzzles(await buildPuzzles(games));
  const openings = await buildOpenings(games, puzzles);
  const endgames = await buildEndgames(games);

  // archive: strongest, most varied games
  const archive = [...games]
    .sort((a, b) => Math.max(b.whiteElo, b.blackElo) - Math.max(a.whiteElo, a.blackElo))
    .slice(0, 600)
    .map((g) => ({
      id: g.id.slice(0, 40),
      w: g.white,
      b: g.black,
      we: g.whiteElo,
      be: g.blackElo,
      d: g.date,
      e: g.event,
      s: g.site,
      r: g.result,
      m: g.moves,
    }));

  const byLevel = [1, 2, 3, 4].map((lvl) => puzzles.filter((p) => p.level === lvl));
  for (let i = 0; i < 4; i++) {
    await fs.writeFile(path.join(OUT, `puzzles-${i + 1}.json`), JSON.stringify(byLevel[i]), 'utf8');
  }
  await fs.writeFile(path.join(OUT, 'openings.json'), JSON.stringify({ classic: openings.classic, tree: openings.tree }), 'utf8');
  await fs.writeFile(path.join(OUT, 'tactics.json'), JSON.stringify(openings.tactics), 'utf8');
  await fs.writeFile(path.join(OUT, 'endgames.json'), JSON.stringify(endgames), 'utf8');
  await fs.writeFile(path.join(OUT, 'games.json'), JSON.stringify(archive), 'utf8');

  const positions = games.reduce((n, g) => n + g.fens.length, 0);
  const meta = {
    generatedAt: new Date().toISOString(),
    source: 'lidraughts.org open game exports (Russian draughts, GameType 25)',
    games: games.length,
    positions,
    puzzles: puzzles.length,
    puzzlesByLevel: byLevel.map((p) => p.length),
    openings: openings.classic.length,
    openingPositions: Object.keys(openings.tree).length,
    endgames: endgames.length,
    archive: archive.length,
    players: new Set(games.flatMap((g) => [g.white, g.black])).size,
  };
  await fs.writeFile(path.join(OUT, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');
  log('\nmeta:', meta);
  log('written to public/data');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
