#!/usr/bin/env node
/**
 * Downloads real Russian draughts games (PDN) from lidraughts.org, the open
 * source draughts server. Every request is filtered to the Russian variant
 * (`perfType=russian`, GameType "25") and opponents are queued so the corpus
 * grows through the real player graph.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

const OUT_DIR = path.resolve('data/raw/lidraughts');
const API = 'https://lidraughts.org/api/games/user/';
const MAX_USERS = Number(process.env.MAX_USERS || 60);
const PER_USER = Number(process.env.PER_USER || 200);
const TARGET_GAMES = Number(process.env.TARGET_GAMES || 12000);
const CONCURRENCY = Number(process.env.CONCURRENCY || 2);
const REQUEST_TIMEOUT = Number(process.env.REQUEST_TIMEOUT || 150000);
const DELAY_MS = Number(process.env.DELAY_MS || 400);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const EXTRA_SEEDS = ['IgorRus', 'AlexeySh', 'shashki64', 'VladimirK', 'TanjaS', 'PetrovGM'];

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

const countGames = (pdn) => (pdn.match(/^\[Event /gm) || []).length;

function russianGamesOnly(pdn) {
  const blocks = pdn.split(/\n\s*\n\s*\n+/);
  const kept = [];
  for (const block of blocks) {
    if (!/^\[Event /m.test(block)) continue;
    if (!/\[GameType "25"\]/.test(block)) continue;
    kept.push(block.trim());
  }
  return kept.join('\n\n\n');
}

function opponents(pdn) {
  const names = new Set();
  for (const m of pdn.matchAll(/^\[(?:White|Black) "([^"]+)"\]$/gm)) names.add(m[1]);
  return [...names];
}

async function fetchUser(user) {
  const file = path.join(OUT_DIR, `${user.replace(/[^\w-]/g, '_')}.pdn`);
  if (await exists(file)) {
    const cached = await fs.readFile(file, 'utf8');
    return { cached: true, games: countGames(cached), pdn: cached };
  }
  const url = `${API}${encodeURIComponent(user)}?max=${PER_USER}&perfType=russian&moves=true&tags=true&clocks=false&evals=false`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/x-draughts-pdn, text/plain' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT),
      });
      if (res.status === 429) {
        const wait = 20 + attempt * 25;
        console.log(`  429 for ${user}, waiting ${wait}s`);
        await sleep(wait * 1000);
        continue;
      }
      if (res.status === 404) {
        console.log(`  404 ${user}`);
        return { cached: false, games: 0, pdn: '' };
      }
      if (!res.ok) {
        console.log(`  ${res.status} ${user}`);
        await sleep(3000);
        continue;
      }
      const text = await res.text();
      const filtered = russianGamesOnly(text);
      const games = countGames(filtered);
      if (games) await fs.writeFile(file, filtered, 'utf8');
      return { cached: false, games, pdn: filtered };
    } catch (err) {
      console.log(`  error ${user}: ${err.message}`);
      if (attempt >= 1) break; // a user that times out twice is skipped
      await sleep(1500);
    }
  }
  return { cached: false, games: 0, pdn: '' };
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const seeds = [];
  const seedFile = path.resolve('data/raw/seed-opponents.txt');
  if (await exists(seedFile)) {
    seeds.push(...(await fs.readFile(seedFile, 'utf8')).split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
  }
  const queue = [...seeds, ...EXTRA_SEEDS];
  const seen = new Set();
  // seed the player graph from everything already downloaded
  try {
    for (const f of await fs.readdir(OUT_DIR)) {
      if (!f.endsWith('.pdn')) continue;
      for (const opp of opponents(await fs.readFile(path.join(OUT_DIR, f), 'utf8'))) queue.push(opp);
    }
  } catch {}
  let totalGames = 0;
  let done = 0;
  let active = 0;

  await new Promise((resolve) => {
    const pump = () => {
      if (done >= MAX_USERS || totalGames >= TARGET_GAMES || (queue.length === 0 && active === 0)) {
        if (active === 0) resolve();
        return;
      }
      while (active < CONCURRENCY && queue.length && done < MAX_USERS) {
        const user = queue.shift();
        if (!user || seen.has(user)) continue;
        seen.add(user);
        done++;
        active++;
        fetchUser(user)
          .then(async ({ games, pdn }) => {
            totalGames += games;
            console.log(`[${done}] ${user}: ${games} russian games | total ~${totalGames}`);
            if (pdn) for (const opp of opponents(pdn)) if (!seen.has(opp)) queue.push(opp);
            await sleep(DELAY_MS);
          })
          .catch((e) => console.log(`  fatal ${user}: ${e.message}`))
          .finally(() => {
            active--;
            pump();
          });
      }
      if (queue.length === 0 && active === 0) resolve();
    };
    pump();
  });
  console.log(`done: ${done} players, ~${totalGames} games`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
