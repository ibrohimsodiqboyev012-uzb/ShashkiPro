#!/usr/bin/env node
/**
 * Fetches Russian draughts games for the players on lidraughts' Russian
 * leaderboard (https://lidraughts.org/player?perf=russian), four at a time.
 * Usage: node scripts/fetch-batch.mjs
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('data/raw/lidraughts');
const TARGET = Number(process.env.TARGET_GAMES || 3200);
const PER_USER = Number(process.env.PER_USER || 100);
const CONCURRENCY = Number(process.env.CONCURRENCY || 4);
const TIMEOUT = Number(process.env.REQUEST_TIMEOUT || 75000);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const count = (t) => (t.match(/^\[Event /gm) || []).length;

function russianOnly(pdn) {
  return pdn
    .split(/\n\s*\n\s*\n+/)
    .filter((b) => /^\[Event /m.test(b) && /\[GameType "25"\]/.test(b))
    .join('\n\n\n');
}

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  let leaders = [];
  try {
    leaders = (await fs.readFile(path.resolve('data/raw/leaders.txt'), 'utf8'))
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    const html = await (await fetch('https://lidraughts.org/player?perf=russian')).text();
    leaders = [...new Set([...html.matchAll(/href="\/@\/([A-Za-z0-9_-]+)"/g)].map((m) => m[1]))];
    await fs.writeFile(path.resolve('data/raw/leaders.txt'), leaders.join('\n'));
  }
  console.log(`players: ${leaders.length}, target ${TARGET} games`);

  let total = 0;
  let done = 0;
  const queue = [...leaders];

  const worker = async () => {
    while (queue.length && total < TARGET) {
      const user = queue.shift();
      if (!user) return;
      const file = path.join(OUT, `${user.replace(/[^\w-]/g, '_')}.pdn`);
      try {
        await fs.access(file);
        done++;
        continue;
      } catch {}
      const url = `https://lidraughts.org/api/games/user/${encodeURIComponent(user)}?max=${PER_USER}&perfType=russian&moves=true&tags=true`;
      try {
        const res = await fetch(url, {
          headers: { Accept: 'application/x-draughts-pdn, text/plain' },
          signal: AbortSignal.timeout(TIMEOUT),
        });
        if (res.status === 429) {
          console.log('  429 — waiting 30s');
          queue.push(user);
          await sleep(30000);
          continue;
        }
        if (!res.ok) {
          done++;
          continue;
        }
        const text = russianOnly(await res.text());
        const games = count(text);
        if (games) await fs.writeFile(file, text, 'utf8');
        total += games;
        done++;
        console.log(`[${done}] ${user}: ${games} | total ${total}`);
      } catch (err) {
        done++;
        console.log(`  ${user}: ${err.message}`);
      }
      await sleep(300);
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  console.log(`finished: ~${total} games, ${done} players`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
