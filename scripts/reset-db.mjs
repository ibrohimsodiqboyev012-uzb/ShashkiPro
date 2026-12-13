#!/usr/bin/env node
/**
 * To'liq tozalash (Restart): barcha profillar, o'yinlar tarixi, reyting va
 * turnir yozuvlari o'chiriladi. Keyin yangi Telegram foydalanuvchisi
 * 1000 ELO va 0 partiya bilan birinchi marta yoziladi.
 *
 * Foydalanish: node scripts/reset-db.mjs
 * Env: TURSO_DATABASE_URL, TURSO_AUTH_TOKEN (yoki ildizdagi `.env`).
 */
import { readFileSync } from 'node:fs';

function loadEnv() {
  try {
    const raw = readFileSync(new URL('../.env', import.meta.url), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      if (!process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  } catch {
    /* .env yo'q: env o'zi berilgan bo'lsin */
  }
}
loadEnv();

const clean = (v) => String(v ?? '').trim().replace(/^['"]+|['"]+$/g, '');
const url = clean(process.env.TURSO_DATABASE_URL)
  .replace(/^libsql:\/\//i, 'https://')
  .replace(/\/+$/, '');
const token = clean(process.env.TURSO_AUTH_TOKEN);
if (!url || !token) {
  console.error('TURSO_DATABASE_URL yoki TURSO_AUTH_TOKEN yo‘q.');
  process.exit(1);
}

function encode(value) {
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? { type: 'integer', value: String(value) }
      : { type: 'float', value: String(value) };
  }
  return { type: 'text', value: String(value) };
}

function decode(cell) {
  if (!cell || cell.type === 'null') return null;
  if (cell.type === 'integer' || cell.type === 'float') return Number(cell.value);
  return cell.value;
}

async function sql(query, args = []) {
  const res = await fetch(`${url}/v2/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      requests: [
        { type: 'execute', stmt: { sql: query, args: args.map(encode) } },
        { type: 'close' },
      ],
    }),
  });
  const data = await res.json().catch(() => null);
  const first = data?.results?.[0];
  if (!res.ok || first?.type === 'error') {
    return { ok: false, rows: [], error: first?.error?.message ?? `http-${res.status}` };
  }
  const rows = (first?.response?.result?.rows ?? []).map((row) => row.map(decode));
  return { ok: true, rows, error: null };
}

// Profil, o'yin va reyting ma'lumotlari. Katalog jadvallari (promo_codes,
// tg_puzzles, tg_groups) saqlanadi.
const TABLES = [
  'pvp_ratings',
  'pvp_rooms',
  'game_history',
  'tournament_rooms',
  'tournament_players',
  'player_badges',
  'tournaments',
  'premium',
  'promo_use',
  'tv_viewers',
  'tv_reactions',
  'tg_group_players',
  'tg_users',
  'tg_challenges',
  'tg_puzzle_answers',
];

for (const table of TABLES) {
  const res = await sql(`DELETE FROM ${table}`);
  console.log(`${res.ok ? 'OK  ' : 'SKIP'} ${table}${res.ok ? '' : ` (${res.error})`}`);
}

await sql('CREATE UNIQUE INDEX IF NOT EXISTS pvp_ratings_telegram_id ON pvp_ratings (telegram_id)');

const checks = [
  ['pvp_ratings', 'SELECT COUNT(*) FROM pvp_ratings'],
  ['game_history', 'SELECT COUNT(*) FROM game_history'],
  ['pvp_rooms', 'SELECT COUNT(*) FROM pvp_rooms'],
  ['premium', 'SELECT COUNT(*) FROM premium'],
];
let failed = false;
for (const [name, query] of checks) {
  const res = await sql(query);
  if (!res.ok) {
    console.log(`?    ${name}: ${res.error}`);
    failed = true;
    continue;
  }
  const count = Number(res.rows[0]?.[0]) || 0;
  console.log(`${count === 0 ? 'CLEAN' : 'DIRTY'} ${name}: ${count}`);
  if (count !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
