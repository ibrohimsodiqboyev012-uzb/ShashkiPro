#!/usr/bin/env bun
/**
 * Botning admin "Masala JSON eksporti" funksiyasi uchun yengil ma'lumot bazasi.
 *
 * Manba: `public/data/puzzles-1..3.json` (2638 ta chuqur masala).
 * Natija: `api/_puzzleExportDb.js` — har bir qator `[id, fen, level, line]`.
 * JSON ga aylantirish `api/_puzzleExport.js` dagi `puzzleToExportJson` da.
 *
 * Ishga tushirish: `bun scripts/gen-puzzle-export-db.ts`
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

type Row = { id: string; fen: string; line: string[]; level?: number };

const rows: Array<[string, string, number, string[]]> = [];
for (const n of [1, 2, 3]) {
  const file = join(ROOT, 'public', 'data', `puzzles-${n}.json`);
  const list = JSON.parse(readFileSync(file, 'utf8')) as Row[];
  for (const row of list) {
    if (!row?.id || !row?.fen || !Array.isArray(row?.line)) continue;
    rows.push([row.id, row.fen, Number(row.level) || n, row.line]);
  }
}

const out = [
  '/**',
  ' * AVTOMATIK YARATILGAN — qo‘lda tahrirlamang.',
  ' * Manba: `public/data/puzzles-1..3.json` (2638 ta masala).',
  ' * Qayta yasash: `bun scripts/gen-puzzle-export-db.ts`',
  ' *',
  ' * Qator formati: [id, fen, level (1 Oson / 2 O‘rta / 3 Qiyin), line (yurishlar)]',
  ' */',
  'export const PUZZLE_EXPORT_ROWS = [',
  ...rows.map((r) => `  ${JSON.stringify(r)},`),
  '];',
  '',
].join('\n');

writeFileSync(join(ROOT, 'api', '_puzzleExportDb.js'), out, 'utf8');
console.log(`yozildi: api/_puzzleExportDb.js — ${rows.length} ta masala`);
