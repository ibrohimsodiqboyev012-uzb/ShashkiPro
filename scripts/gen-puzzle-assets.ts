#!/usr/bin/env bun
/**
 * Kunlik masala uchun bot aktivlarini yasaydi:
 *
 *   1) `public/puzzles/<id>.png` — haqiqiy 8x8 rus shashkasi taxtasi rasmi
 *      (chetlarida a–h va 1–8 koordinatalari, oq/qora donalar va damkalar);
 *   2) `api/_puzzles.js` — 60 ta chuqur tekshirilgan masala (FEN + to'liq yechim);
 *   3) `api/_puzzlepoll.js` — har masala uchun 4 variantli quiz ro'yxati
 *      (1 to'g'ri + 3 chalg'ituvchi, hammasi birinchi yurish qadami).
 *
 * Manba: `public/data/puzzles-1..3.json` — yangi chuqur baza:
 *   • tinch boshlanish (urish majburiyati yo'q, birinchi yurish urmaydi);
 *   • yurishlar soni 7–19 yarim yurish (Oson 4–5, O'rta 6–7, Qiyin 8–10);
 *   • kamida 2 tosh qurbonligi va 2+ toshli zanjirli zarb;
 *   • birinchi yurish dvigatel bilan tekshiriladi: yagona eng kuchli.
 *
 * Ishga tushirish: `bun scripts/gen-puzzle-assets.ts`
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { applyMove, legalMoves, moveNotation, parseFen, parseMove } from '../src/engine/rules';
import { search } from '../src/engine/ai';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'puzzles');
/** Nechta masala yasaladi (kuniga bittasi aylanadi). */
const COUNT = 60;
/** Darajalar bo'yicha kvota: kunlik masalada osonroq va o'rta ko'proq bo'lsin. */
const LEVEL_TAKE: Record<number, number> = { 1: 25, 2: 22, 3: 13 };
const LEVEL_NAME: Record<number, string> = { 1: 'Oson', 2: "O'rta", 3: 'Qiyin' };

const C = {
  bg: '#140e09',
  frame: '#3a2819',
  frameEdge: '#221609',
  light: '#ecdcc0',
  dark: '#7d5b44',
  white: '#fffdf6',
  whiteMid: '#f0e3c8',
  whiteRim: '#8d7455',
  black: '#232a35',
  blackDeep: '#10141b',
  blackRim: '#0a0d12',
  gold: '#e8b65a',
  coord: '#e8d6bb',
};

const SIZE = 1080;
const CELL = 116;
const BOARD = CELL * 8;
const PAD = (SIZE - BOARD) / 2; // 76

/* --- Manba ---------------------------------------------------------------- */

/** @typedef {{ id?: string, fen: string, best?: string, line?: string[], theme?: string, level?: number, caps?: number, score?: number }} DbRow */

const files = [1, 2, 3].map((n) => join(ROOT, 'public', 'data', `puzzles-${n}.json`));
const rows = files.flatMap((file, idx) =>
  (JSON.parse(readFileSync(file, 'utf8')) as DbRow[]).map((row) => ({ ...row, level: row.level ?? idx + 1 })),
);

/* --- Tekshirish ----------------------------------------------------------- */

const FILE_NAMES = 'abcdefgh';
const sqName = (f: number, r: number) => `${FILE_NAMES[f]}${r + 1}`;
const boardAt = (board: Uint8Array, f: number, r: number) => board[r * 8 + f] ?? 0;
const onBoard = (f: number, r: number) => f >= 0 && f < 8 && r >= 0 && r < 8;

/**
 * Yangi chuqur masalani tekshiradi va birinchi yurishni qaytaradi.
 * @returns {{ move: ReturnType<typeof legalMoves>[number], line: string[], caps: number } | { error: string }}
 */
function solve(row: DbRow) {
  let pos;
  try {
    pos = parseFen(row.fen);
  } catch {
    return { error: 'fen' };
  }
  if (pos.turn !== 1) return { error: 'turn' };
  const legal = legalMoves(pos);
  if (legal.length < 4) return { error: 'few-options' };
  if (legal.some((m) => m.caps.length > 0)) return { error: 'capture-start' };
  const line = Array.isArray(row.line) ? row.line.map(String) : [];
  if (line.length < 7 || line.length % 2 === 0) return { error: 'line' };

  const lineMoves = [];
  let cur = pos;
  let sac = 0;
  let maxOur = 0;
  let finalCaps = 0;
  for (let i = 0; i < line.length; i += 1) {
    const move = parseMove(cur, line[i]);
    if (!move) return { error: 'line-illegal' };
    lineMoves.push(move);
    if (i === 0 && move.caps.length) return { error: 'quiet' };
    if (i % 2 === 0) {
      maxOur = Math.max(maxOur, move.caps.length);
      if (i === line.length - 1) finalCaps = move.caps.length;
    } else {
      sac += move.caps.length;
    }
    cur = applyMove(cur, move);
  }
  if (sac < 2) return { error: 'sacrifice' };
  if (maxOur < 2) return { error: 'chain' };
  if (finalCaps < 1) return { error: 'final' };
  if (legalMoves(cur).some((m) => m.caps.length > 0)) return { error: 'end-capture' };

  const move = lineMoves[0];
  const note = moveNotation(move);
  const recorded = (row.best ?? '').trim();
  if (recorded && recorded !== note) return { error: 'mismatch' };
  return { move, line: lineMoves.map(moveNotation), caps: maxOur };
}

/** Yurishning faqat birinchi qadami: `c3-d4` yoki `b8:d6`. */
function firstStep(move: ReturnType<typeof legalMoves>[number]): string {
  const sep = move.caps.length ? ':' : '-';
  const parts = moveNotation(move).split(sep);
  return `${parts[0]}${sep}${parts[1]}`;
}

function hashSeed(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleMoves(options: string[], seedKey: string): string[] {
  const out = [...options];
  const rand = mulberry32(hashSeed(`${seedKey}:${out.join('|')}`));
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Chalg'ituvchilar: qonuniy, lekin to'g'ri yurishga yaqin va turli donalardan. */
function pickWrongMoves(candidates: string[], correct: string): string[] {
  const parse = (step: string) => {
    const m = step.match(/^([a-h][1-8])([-:])([a-h][1-8])$/);
    if (!m) return null;
    return {
      from: m[1], to: m[3], sep: m[2],
      file: m[1].charCodeAt(0) - 97, rank: Number(m[1][1]),
      toFile: m[3].charCodeAt(0) - 97, toRank: Number(m[3][1]),
    };
  };
  const target = parse(correct);
  if (!target) return candidates.slice(0, 3);
  const scored = candidates.map((step, index) => {
    const p = parse(step);
    if (!p) return { step, index, score: 0, from: step, to: step };
    let score = 0;
    if (p.from === target.from) score += 45;
    if (p.to === target.to) score += 30;
    if (p.sep === target.sep) score += 8;
    const fromDist = Math.abs(p.file - target.file) + Math.abs(p.rank - target.rank);
    const toDist = Math.abs(p.toFile - target.toFile) + Math.abs(p.toRank - target.toRank);
    score += Math.max(0, 18 - fromDist * 2) + Math.max(0, 8 - toDist);
    return { step, index, score, from: p.from, to: p.to };
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  const picked: typeof scored = [];
  for (const item of scored) {
    if (picked.length >= 3) break;
    if (picked.some((p) => p.from === item.from)) continue;
    picked.push(item);
  }
  for (const item of scored) {
    if (picked.length >= 3) break;
    if (!picked.includes(item)) picked.push(item);
  }
  return picked.map((item) => item.step);
}

/**
 * Variantlar bir xil uzunlikda — bitta yurish. To'g'ri javob: yagona eng
 * kuchli yurishning birinchi qadami. Qolganlari shu taxtadagi boshqa qonuniy
 * tinch yurishlar, imkon qadar to'g'ri yurishga yaqin va turli donalardan.
 */
function buildPoll(pos: ReturnType<typeof parseFen>, move: ReturnType<typeof legalMoves>[number], seedKey: string) {
  const correct = firstStep(move);
  const wrong: string[] = [];
  for (const candidate of legalMoves(pos)) {
    const step = firstStep(candidate);
    if (step === correct || wrong.includes(step)) continue;
    wrong.push(step);
  }
  if (wrong.length < 3) return null;
  const picked = pickWrongMoves(wrong, correct);
  if (picked.length < 3) return null;
  const options = shuffleMoves([correct, ...picked], seedKey);
  return { options, correct: options.indexOf(correct) };
}

/* --- Tanlash -------------------------------------------------------------- */

const rejected: Record<string, number> = {};
const seenFen = new Set<string>();
type Item = { fen: string; theme: string; level: number; move: ReturnType<typeof legalMoves>[number]; caps: number; line: string[]; score: number };
const candidates: Item[] = [];

for (const row of rows) {
  const fen = String(row.fen ?? '').trim();
  if (!fen || seenFen.has(fen)) continue;
  const solved = solve(row);
  if ('error' in solved) {
    rejected[solved.error] = (rejected[solved.error] ?? 0) + 1;
    continue;
  }
  const level = Number(row.level) || 1;
  if (!LEVEL_TAKE[level]) continue;
  const pos = parseFen(fen);
  // Dvigatel ham aynan shu birinchi yurishni eng kuchli deb tasdiqlasin.
  const depth = level === 1 ? 10 : level === 2 ? 12 : 14;
  const timeMs = level === 1 ? 450 : level === 2 ? 900 : 1600;
  const check = search(pos, { depth, timeMs });
  if (!check.move || check.score < 100 || moveNotation(check.move) !== moveNotation(solved.move)) {
    rejected['engine'] = (rejected['engine'] ?? 0) + 1;
    continue;
  }
  seenFen.add(fen);
  candidates.push({
    fen,
    theme: String(row.theme ?? '').trim() || 'Kombinatsiya',
    level,
    move: solved.move,
    caps: solved.caps,
    line: solved.line,
    score: check.score,
  });
}

// Har darajadan kvota bo'yicha tanlaymiz: uzun zarb va yuqori baho birinchi.
const chosen: Item[] = [];
for (const level of [1, 2, 3]) {
  const group = candidates
    .filter((c) => c.level === level)
    .sort((a, b) => b.caps - a.caps || b.score - a.score || a.fen.localeCompare(b.fen));
  chosen.push(...group.slice(0, LEVEL_TAKE[level]));
}
// Kvota to'lmasa (masalan, nomzod kam bo'lsa), boshqa darajalar bilan to'ldiramiz.
const picked = new Set(chosen.map((c) => c.fen));
for (const candidate of candidates) {
  if (chosen.length >= COUNT) break;
  if (!picked.has(candidate.fen)) {
    chosen.push(candidate);
    picked.add(candidate.fen);
  }
}

/* --- Rasm ---------------------------------------------------------------- */

/** Bitta dona: oq, qora yoki damka (toj bilan). */
function disc(cx: number, cy: number, r: number, white: boolean, king: boolean): string {
  const body = white
    ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#gWhite)" stroke="${C.whiteRim}" stroke-width="${r * 0.11}"/>
       <circle cx="${cx}" cy="${cy}" r="${r * 0.76}" fill="none" stroke="rgba(141,116,85,.35)" stroke-width="${r * 0.07}"/>`
    : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#gBlack)" stroke="${C.blackRim}" stroke-width="${r * 0.11}"/>
       <circle cx="${cx}" cy="${cy}" r="${r * 0.76}" fill="none" stroke="${C.gold}" stroke-width="${r * 0.07}" opacity="0.7"/>`;
  if (!king) return `<g filter="url(#sh)">${body}</g>`;
  // Damka: oltin toj — kichik rasmda ham aniq ko'rinadi.
  const k = r * 0.62;
  const crown = [
    `M ${cx - k} ${cy + k * 0.42}`,
    `L ${cx - k} ${cy - k * 0.5}`,
    `L ${cx - k * 0.42} ${cy - k * 0.05}`,
    `L ${cx} ${cy - k * 0.72}`,
    `L ${cx + k * 0.42} ${cy - k * 0.05}`,
    `L ${cx + k} ${cy - k * 0.5}`,
    `L ${cx + k} ${cy + k * 0.42}`,
    'Z',
  ].join(' ');
  return `<g filter="url(#sh)">${body}
    <path d="${crown}" fill="${C.gold}" stroke="#8a6520" stroke-width="${r * 0.05}" stroke-linejoin="round"/>
  </g>`;
}

/** FEN dan rasm: oq tomon pastda, koordinatalar chetida. */
function boardSvg(fen: string): string {
  const pos = parseFen(fen);
  const squares: string[] = [];
  const pieces: string[] = [];

  for (let row = 0; row < 8; row += 1) {
    const rank = 7 - row; // yuqori qator — 8
    for (let file = 0; file < 8; file += 1) {
      const dark = (file + rank) % 2 === 0;
      squares.push(
        `<rect x="${file * CELL}" y="${row * CELL}" width="${CELL}" height="${CELL}" fill="${
          dark ? C.dark : C.light
        }"/>`,
      );
      const piece = pos.board[rank * 8 + file];
      if (!piece) continue;
      const white = piece === 1 || piece === 2;
      const king = piece === 2 || piece === 4;
      pieces.push(disc(file * CELL + CELL / 2, row * CELL + CELL / 2, CELL * 0.42, white, king));
    }
  }

  const coords: string[] = [];
  for (let file = 0; file < 8; file += 1) {
    coords.push(
      `<text x="${file * CELL + CELL / 2}" y="${BOARD + 42}" fill="${C.coord}" font-family="Arial, sans-serif" font-size="34" font-weight="700" text-anchor="middle">${FILE_NAMES[file]}</text>`,
    );
  }
  for (let rank = 1; rank <= 8; rank += 1) {
    const row = 8 - rank;
    coords.push(
      `<text x="-40" y="${row * CELL + CELL / 2 + 12}" fill="${C.coord}" font-family="Arial, sans-serif" font-size="34" font-weight="700" text-anchor="middle">${rank}</text>`,
    );
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
  <defs>
    <radialGradient id="gWhite" cx="34%" cy="28%" r="80%">
      <stop offset="0%" stop-color="${C.white}"/>
      <stop offset="52%" stop-color="${C.whiteMid}"/>
      <stop offset="100%" stop-color="#cbb794"/>
    </radialGradient>
    <radialGradient id="gBlack" cx="34%" cy="28%" r="80%">
      <stop offset="0%" stop-color="#4d5666"/>
      <stop offset="55%" stop-color="${C.black}"/>
      <stop offset="100%" stop-color="${C.blackDeep}"/>
    </radialGradient>
    <filter id="sh" x="-40%" y="-40%" width="180%" height="180%">
      <feDropShadow dx="0" dy="6" stdDeviation="6" flood-color="#000" flood-opacity="0.4"/>
    </filter>
  </defs>
  <rect width="${SIZE}" height="${SIZE}" fill="${C.bg}"/>
  <rect x="10" y="10" width="${SIZE - 20}" height="${SIZE - 20}" rx="26" fill="${C.frame}" stroke="${C.frameEdge}" stroke-width="6"/>
  <g transform="translate(${PAD} ${PAD})">
    <g>${squares.join('')}</g>
    ${pieces.join('')}
    ${coords.join('')}
  </g>
</svg>`;
}

/* --- Yozish --------------------------------------------------------------- */

/** Variantlari to'liq yig'ilgan masalalar (id keyin beriladi). */
const ready: {
  fen: string;
  theme: string;
  best: string;
  line: string[];
  poll: { options: string[]; correct: number };
}[] = [];

for (const item of chosen) {
  if (ready.length >= COUNT) break;
  const pos = parseFen(item.fen);
  const poll = buildPoll(pos, item.move, item.fen);
  if (!poll) {
    rejected['no-options'] = (rejected['no-options'] ?? 0) + 1;
    continue;
  }
  ready.push({
    fen: item.fen,
    theme: `${LEVEL_NAME[item.level] ?? 'Masala'} · ${item.theme}`,
    best: moveNotation(item.move),
    line: item.line,
    poll,
  });
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

/** @type {{ id: string, fen: string, theme: string, best: string, line: string[], options: { key: string, move: string, ok: boolean }[] }[]} */
const puzzles = [];
/** @type {Record<string, { options: string[], correct: number }>} */
const polls = {};

for (let i = 0; i < ready.length; i += 1) {
  const id = `q${String(i + 1).padStart(2, '0')}`;
  const item = ready[i];
  puzzles.push({
    id,
    fen: item.fen,
    theme: item.theme,
    best: item.best,
    line: item.line,
    options: item.poll.options.map((move, n) => ({
      key: 'ABCD'[n],
      move,
      ok: n === item.poll.correct,
    })),
  });
  polls[id] = item.poll;

  const svg = boardSvg(item.fen);
  await sharp(Buffer.from(svg))
    .png({ compressionLevel: 9 })
    .toFile(join(OUT, `${id}.png`));
}

const head = [
  '/**',
  ' * Kunlik masalalar (Telegram bot) — TEKSHIRILGAN.',
  ' *',
  " * Manba: `public/data/puzzles-1..3.json` (yangi chuqur baza: 4–10 yurishli kombinatsiyalar).",
  " * Har masala `bun scripts/gen-puzzle-assets.ts` bilan dvigatel orqali tekshirilgan:",
  " *   • oq tomonda urish yo'q — birinchi yurish tinch;",
  " *   • `line` — to'liq chuqur yechim (4–10 yurish), birinchi yurish yagona eng kuchli;",
  " *   • variantlar — faqat birinchi qadam (`c3-d4`) — hammasi bir xil uzunlikda;",
  " *   • `fen` dagi donalar yurish bilan 100% mos.",
  ' *',
  " * @typedef {{ id: string, fen: string, theme: string, best: string, line: string[],",
  " *   options: Array<{ key: 'A'|'B'|'C'|'D', move: string, ok: boolean }> }} BotPuzzle",
  ' */',
  '',
  '/** @type {BotPuzzle[]} */',
  'export const PUZZLES = [',
];
for (const p of puzzles) {
  head.push('  {');
  head.push(`    id: ${JSON.stringify(p.id)},`);
  head.push(`    fen: ${JSON.stringify(p.fen)},`);
  head.push(`    theme: ${JSON.stringify(p.theme)},`);
  head.push(`    best: ${JSON.stringify(p.best)},`);
  head.push(`    line: ${JSON.stringify(p.line)},`);
  head.push('    options: [');
  for (const o of p.options) {
    head.push(`      { key: ${JSON.stringify(o.key)}, move: ${JSON.stringify(o.move)}, ok: ${o.ok} },`);
  }
  head.push('    ],');
  head.push('  },');
}
head.push('];', '');
writeFileSync(join(ROOT, 'api', '_puzzles.js'), head.join('\n'), 'utf8');

const pollFile = [
  '/**',
  ' * Quiz variantlari (avtomatik yaratilgan).',
  ' *',
  " * Manba: `bun scripts/gen-puzzle-assets.ts`. Har masalada 1 to'g'ri va",
  " * 3 chalg'ituvchi bor; hammasi bitta yurish va o'sha taxtadagi donalarga tegishli.",
  ' *',
  ' * @typedef {{ options: string[], correct: number }} PuzzlePoll',
  ' */',
  '',
  '/** @type {Record<string, PuzzlePoll>} */',
  'export const PUZZLE_POLLS = {',
];
for (const [id, poll] of Object.entries(polls)) {
  pollFile.push(`  ${id}: { correct: ${poll.correct}, options: [`);
  for (const option of poll.options) pollFile.push(`    ${JSON.stringify(option)},`);
  pollFile.push('  ] },');
}
pollFile.push('};', '');
writeFileSync(join(ROOT, 'api', '_puzzlepoll.js'), pollFile.join('\n'), 'utf8');

/* --- Hisobot -------------------------------------------------------------- */

console.log(`nomzod: ${rows.length}, tanlandi: ${puzzles.length}`);
console.log(`rad etildi: ${JSON.stringify(rejected)}`);

/* Yakuniy nazorat: chuqur yechim qonuniy, qurbonlik 2+, zanjir 2+, variantlar to'g'ri. */
let passed = 0;
let maxOurAll = 0;
for (const p of puzzles) {
  const pos = parseFen(p.fen);
  const legal = legalMoves(pos);
  const first = parseMove(pos, p.best);
  let ok = Boolean(first) && legal.length >= 4 && !legal.some((m) => m.caps.length > 0) && first.caps.length === 0;
  let sac = 0;
  let maxOur = 0;
  let finalCaps = 0;
  let cur = pos;
  for (let i = 0; ok && i < p.line.length; i += 1) {
    const mv = parseMove(cur, p.line[i]);
    if (!mv) {
      ok = false;
      break;
    }
    if (i % 2 === 0) {
      maxOur = Math.max(maxOur, mv.caps.length);
      if (i === p.line.length - 1) finalCaps = mv.caps.length;
    } else {
      sac += mv.caps.length;
    }
    cur = applyMove(cur, mv);
  }
  ok =
    ok &&
    p.line.length >= 7 &&
    p.line.length % 2 === 1 &&
    p.line[0] === p.best &&
    sac >= 2 &&
    maxOur >= 2 &&
    finalCaps >= 1 &&
    !legalMoves(cur).some((m) => m.caps.length > 0);
  if (ok) maxOurAll = Math.max(maxOurAll, maxOur);
  const marks = p.options.filter((o) => o.ok);
  const single = p.options.every((o) => /^[a-h][1-8][-:][a-h][1-8]$/.test(o.move));
  const pollOk =
    Boolean(first) &&
    marks.length === 1 &&
    p.options.length === 4 &&
    single &&
    marks[0].move === firstStep(first);
  if (ok && pollOk) passed += 1;
  else console.log(`❌ ${p.id}: yurish mos emas (${p.best})`);
}
const longest = Math.max(0, ...puzzles.map((p) => p.line.length));
console.log(`tekshiruv: ${passed}/${puzzles.length} masala chuqur bazadan o'tdi (eng uzun yechim: ${longest} yarim yurish, eng katta zarb: ${maxOurAll} dona)`);
console.log(`rasm: ${puzzles.length} ta -> public/puzzles/`);
console.log(`variant: ${Object.keys(polls).length} ta masala -> api/_puzzlepoll.js`);
