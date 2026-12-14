#!/usr/bin/env bun
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

const BASE = 'https://64.damki.net';
const OUT = join('data', 'raw', 'damki');
const UA = 'ShashkiPro puzzle bot';
const decoder = new TextDecoder('windows-1251');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function page(url, tries = 3) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA } });
      if (!res.ok) throw new Error(`http ${res.status}`);
      return decoder.decode(await res.arrayBuffer());
    } catch (err) {
      if (i === tries - 1) throw err;
      await sleep(800);
    }
  }
  return '';
}

const text = (html, re) => {
  const m = html.match(re);
  return m ? m[1].trim() : '';
};

function parseMoves(html) {
  const m = html.match(/<div class="board-signature"><h2>([^<]*)<\/h2>/);
  if (!m) return { line: [], result: '' };
  const cleaned = m[1].replace(/\([^)]*\)/g, ' ');
  const raw = cleaned.replace(/\d+\./g, ' ').replace(/\s+/g, ' ').trim();
  const tokens = raw.split(' ').filter(Boolean);
  const result = /^(1-0|0-1|1\/2-1\/2)$/.test(tokens[tokens.length - 1] ?? '') ? tokens.pop() : '';
  return { line: tokens.slice(0, 40), result };
}

const progressFile = join(OUT, 'progress-all.json');
let start = 1;
let rows = [];
if (existsSync(progressFile)) {
  const p = JSON.parse(readFileSync(progressFile, 'utf8'));
  start = p.next;
  rows = p.rows;
  console.log(`resume from ${start}, have ${rows.length}`);
}

const MAX = 2000;
for (let id = start; id <= MAX; id += 1) {
  try {
    const problem = await page(`${BASE}/problem/${id}`);
    const answer = await page(`${BASE}/answer/${id}`);
    const fen = text(problem, /\[FEN "([^"]+)"\]/);
    const { line, result } = parseMoves(answer);
    const rating = Number(text(problem, /Рейтинг: <b>(\d+)<\/b> из 10/)) || 0;
    if (fen && line.length) {
      rows.push({
        id,
        fen,
        label: text(problem, /id="boardlabel">([^<]*)</),
        rating,
        author: text(problem, /Автор задачи: <b>([^<]*)</),
        goal: text(problem, /id="seltext">([^<]*)</),
        line,
        result,
      });
    }
    if (id % 50 === 0) {
      writeFileSync(progressFile, JSON.stringify({ next: id + 1, rows }));
      console.log(`${id}/${MAX} ... collected ${rows.length}`);
    }
    await sleep(150);
  } catch (err) {
    console.log(`#${id}: xato ${err.message}`);
  }
}

mkdirSync(dirname(join(OUT, 'x')), { recursive: true });
writeFileSync(join(OUT, 'problems-all.json'), JSON.stringify(rows, null, 1), 'utf8');
try { writeFileSync(progressFile, JSON.stringify({ next: MAX + 1, rows })); } catch {}
console.log(`saqlandi: ${rows.length} masala -> problems-all.json`);
