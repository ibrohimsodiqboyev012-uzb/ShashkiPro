#!/usr/bin/env node
/**
 * Bot uchun ikki rasm yasaydi: kvadrat avatar va keng banner.
 *
 * Doska aniq chiziladi (8x8, faqat ikki rang almashinadi), chunki generativ
 * model kataklarni noto'g'ri chizadi. Ranglar `src/styles.css` dagi bilan bir xil:
 *   katak: #ecdcc0 / #7d5b44, oq dona: #f0e3c8, qora dona: #232a35.
 *
 * Ishga tushirish: node scripts/gen-bot-images.mjs [chiqish papkasi]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || join(ROOT, 'release', 'bot-images'));

const C = {
  light: '#ecdcc0',
  dark: '#7d5b44',
  frame: '#6b4a35',
  frameEdge: '#4e3526',
  white: '#fffdf6',
  whiteMid: '#f0e3c8',
  whiteRim: '#8d7455',
  black: '#232a35',
  blackDeep: '#10141b',
  blackRim: '#0a0d12',
  gold: '#e8b65a',
};

/** Bitta disk (shashka donasi). */
function disc(cx, cy, r, kind) {
  if (kind === 'white') {
    return `<g filter="url(#sh)">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#gWhite)" stroke="${C.whiteRim}" stroke-width="${r * 0.11}"/>
      <circle cx="${cx}" cy="${cy}" r="${r * 0.74}" fill="none" stroke="rgba(141,116,85,.35)" stroke-width="${r * 0.07}"/>
    </g>`;
  }
  return `<g filter="url(#sh)">
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#gBlack)" stroke="${C.blackRim}" stroke-width="${r * 0.11}"/>
    <circle cx="${cx}" cy="${cy}" r="${r * 0.74}" fill="none" stroke="${C.gold}" stroke-width="${r * 0.08}" opacity="0.75"/>
  </g>`;
}

/** 8x8 doska. `pieces` — [qator, ustun, 'white'|'black'] ro'yxati. */
function board({ x, y, cell, pieces, rotate = 0, radius = 0 }) {
  const size = cell * 8;
  const pad = Math.round(cell * 0.34);
  const squares = [];
  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const fill = (r + c) % 2 === 0 ? C.light : C.dark;
      squares.push(
        `<rect x="${c * cell}" y="${r * cell}" width="${cell}" height="${cell}" fill="${fill}"/>`,
      );
    }
  }
  const discs = pieces
    .map(([r, c, kind]) => disc(c * cell + cell / 2, r * cell + cell / 2, cell * 0.39, kind))
    .join('');
  return `<g transform="translate(${x} ${y}) rotate(${rotate} ${size / 2} ${size / 2})">
    <rect x="${-pad}" y="${-pad}" width="${size + pad * 2}" height="${size + pad * 2}" rx="${radius || pad}" fill="${C.frame}"/>
    <rect x="${-pad * 0.35}" y="${-pad * 0.35}" width="${size + pad * 0.7}" height="${size + pad * 0.7}" rx="${(radius || pad) * 0.6}" fill="${C.frameEdge}"/>
    <g>${squares.join('')}</g>
    ${discs}
  </g>`;
}

const DEFS = `<defs>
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
    <feDropShadow dx="0" dy="${6}" stdDeviation="${6}" flood-color="#000" flood-opacity="0.38"/>
  </filter>
  <filter id="shBoard" x="-30%" y="-30%" width="160%" height="160%">
    <feDropShadow dx="0" dy="18" stdDeviation="22" flood-color="#000" flood-opacity="0.5"/>
  </filter>
</defs>`;

// --- avatar: 1024×1024 ------------------------------------------------------
const AV = 1024;
const avatarCell = 100;
const avatarPieces = [
  [1, 2, 'white'],
  [2, 3, 'white'],
  [5, 6, 'black'],
  [6, 5, 'black'],
];
const avatarSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${AV}" height="${AV}" viewBox="0 0 ${AV} ${AV}">
  ${DEFS}
  <rect width="${AV}" height="${AV}" fill="url(#bgA)"/>
  <defs>
    <radialGradient id="bgA" cx="50%" cy="38%" r="78%">
      <stop offset="0%" stop-color="#3f2e22"/>
      <stop offset="100%" stop-color="#150f0a"/>
    </radialGradient>
  </defs>
  <g filter="url(#shBoard)">
    ${board({ x: (AV - avatarCell * 8) / 2, y: (AV - avatarCell * 8) / 2, cell: avatarCell, pieces: avatarPieces })}
  </g>
</svg>`;

// --- banner: 1392×752 ------------------------------------------------------
const BW = 1392;
const BH = 752;
const bannerCell = 58;
const bannerPieces = [];
// Rus shashkasida donalar faqat qora katakda turadi: (qator + ustun) toq bo'ladi.
for (let c = 0; c < 8; c += 1) {
  if ((0 + c) % 2 === 1) bannerPieces.push([0, c, 'black']);
  if ((1 + c) % 2 === 1) bannerPieces.push([1, c, 'black']);
  if ((6 + c) % 2 === 1) bannerPieces.push([6, c, 'white']);
  if ((7 + c) % 2 === 1) bannerPieces.push([7, c, 'white']);
}
bannerPieces.push([3, 2, 'black'], [3, 6, 'black'], [4, 1, 'white'], [4, 5, 'white']);

const bannerSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${BW}" height="${BH}" viewBox="0 0 ${BW} ${BH}">
  ${DEFS}
  <defs>
    <linearGradient id="bgB" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#120c08"/>
      <stop offset="52%" stop-color="#241a12"/>
      <stop offset="100%" stop-color="#3b2a1d"/>
    </linearGradient>
    <radialGradient id="glowB" cx="82%" cy="24%" r="60%">
      <stop offset="0%" stop-color="${C.gold}" stop-opacity="0.20"/>
      <stop offset="100%" stop-color="${C.gold}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${BW}" height="${BH}" fill="url(#bgB)"/>
  <rect width="${BW}" height="${BH}" fill="url(#glowB)"/>
  <g filter="url(#shBoard)">
    ${board({ x: BW - bannerCell * 8 - 96, y: (BH - bannerCell * 8) / 2, cell: bannerCell, pieces: bannerPieces, rotate: -4 })}
  </g>
</svg>`;

mkdirSync(OUT, { recursive: true });

const jobs = [
  { name: 'avatar.jpg', svg: avatarSvg, w: AV, h: AV },
  { name: 'banner.jpg', svg: bannerSvg, w: BW, h: BH },
];

for (const job of jobs) {
  const svgPath = join(OUT, job.name.replace('.jpg', '.svg'));
  writeFileSync(svgPath, job.svg);
  await sharp(Buffer.from(job.svg))
    .flatten({ background: '#150f0a' })
    .jpeg({ quality: 94, chromaSubsampling: '4:4:4' })
    .toFile(join(OUT, job.name));
  console.log(`${job.name}  ${job.w}x${job.h}`);
}

console.log(`chiqish: ${OUT}`);
