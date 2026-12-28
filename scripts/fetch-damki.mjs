#!/usr/bin/env bun
/**
 * 64.damki.net dan rus shashkasi KOMPOZITSIYALARINI yuklaydi.
 *
 * Saytda masalalar qiyinlik bo'yicha 1–10 ball bilan baholangan. Biz faqat
 * eng qiyinlarini olamiz: «Сложные» (7–8 ball) va «Мастерам» (9–10 ball).
 *
 * Har bir masala uchun saqlanadi:
 *   id, fen (sayt yozuvida), label, rating, author, goal,
 *   line (yechim yurushlari, oq va qora navbat bilan), result.
 *
 * Natija: `data/raw/damki/problems.json`.
 * Ishga tushirish: `bun scripts/fetch-damki.mjs`
 */
import { mkdirSync, writeFileSync } from 'node:fs';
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

async function collectIds() {
  const ids = new Set();
  for (const section of ['difficult', 'professionall']) {
    for (let p = 1; p <= 40; p += 1) {
      let html = '';
      try {
        html = await page(`${BASE}/${section}/${p}`);
      } catch {
        break;
      }
      const found = [...html.matchAll(/https:\/\/64\.damki\.net\/problem\/(\d+)/g)].map((m) => Number(m[1]));
      const fresh = found.filter((id) => !ids.has(id));
      if (!fresh.length) break;
      fresh.forEach((id) => ids.add(id));
      await sleep(250);
    }
  }
  return [...ids].sort((a, b) => a - b);
}

const text = (html, re) => {
  const m = html.match(re);
  return m ? m[1].trim() : '';
};

function parseMoves(html) {
  const m = html.match(/<div class="board-signature"><h2>([^<]*)<\/h2>/);
  if (!m) return { line: [], result: '' };
  // Qavs ichidagi muqobil yurishlar olinmaydi — faqat asosiy yechim.
  const cleaned = m[1].replace(/\([^)]*\)/g, ' ');
  const raw = cleaned.replace(/\d+\./g, ' ').replace(/\s+/g, ' ').trim();
  const tokens = raw.split(' ').filter(Boolean);
  const result = /^(1-0|0-1|1\/2-1\/2)$/.test(tokens[tokens.length - 1] ?? '') ? tokens.pop() : '';
  return { line: tokens.slice(0, 40), result };
}

const ids = await collectIds();
console.log(`masala raqamlari: ${ids.length}`);

const rows = [];
for (let i = 0; i < ids.length; i += 1) {
  const id = ids[i];
  try {
    const problem = await page(`${BASE}/problem/${id}`);
    const answer = await page(`${BASE}/answer/${id}`);
    const fen = text(problem, /\[FEN "([^"]+)"\]/);
    const { line, result } = parseMoves(answer);
    if (!fen || !line.length) continue;
    rows.push({
      id,
      fen,
      label: text(problem, /id="boardlabel">([^<]*)</),
      rating: Number(text(problem, /Рейтинг: <b>(\d+)<\/b> из 10/)) || 0,
      author: text(problem, /Автор задачи: <b>([^<]*)</),
      goal: text(problem, /id="seltext">([^<]*)</),
      line,
      result,
    });
    if ((i + 1) % 25 === 0) console.log(`${i + 1}/${ids.length} …`);
    await sleep(200);
  } catch (err) {
    console.log(`#${id}: xato ${err.message}`);
  }
}

mkdirSync(dirname(join(OUT, 'x')), { recursive: true });
writeFileSync(join(OUT, 'problems.json'), JSON.stringify(rows, null, 1), 'utf8');
console.log(`saqlandi: ${rows.length} masala -> ${join(OUT, 'problems.json')}`);
