#!/usr/bin/env node
/**
 * Grows the Russian draughts corpus: takes usernames from several pages of the
 * lidraughts Russian leaderboard plus opponents that already appear in the
 * downloaded files, and downloads up to PER_USER games for each new player.
 *
 * Usage: node scripts/fetch-more.mjs
 *   PAGES=20 MAX_USERS=900 PER_USER=200 CONCURRENCY=4
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('data/raw/lidraughts');
const PAGES = Number(process.env.PAGES || 20);
const MAX_USERS = Number(process.env.MAX_USERS || 900);
const PER_USER = Number(process.env.PER_USER || 200);
const CONCURRENCY = Number(process.env.CONCURRENCY || 4);
const TIMEOUT = Number(process.env.REQUEST_TIMEOUT || 120000);
const FALLBACK = 40;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const count = (t) => (t.match(/^\[Event /gm) || []).length;
const safe = (u) => u.replace(/[^\w-]/g, '_');

function russianOnly(pdn) {
  return pdn
    .split(/\n\s*\n\s*\n+/)
    .filter((b) => /^\[Event /m.test(b) && /\[GameType "25"\]/.test(b))
    .join('\n\n\n');
}

async function leaderboardUsers() {
  const users = [];
  for (let page = 1; page <= PAGES; page += 1) {
    try {
      const res = await fetch(`https://lidraughts.org/player?perf=russian&page=${page}`, {
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) break;
      const html = await res.text();
      const found = [...html.matchAll(/href="\/@\/([A-Za-z0-9_-]+)"/g)].map((m) => m[1]);
      const fresh = [...new Set(found)].filter((u) => !users.includes(u));
      if (!fresh.length) break;
      users.push(...fresh);
      console.log(`leaderboard page ${page}: +${fresh.length} (${users.length})`);
    } catch (err) {
      console.log(`page ${page}: ${err.message}`);
      break;
    }
  }
  return users;
}

async function existingOpponents() {
  const names = new Set();
  for (const f of await fs.readdir(OUT)) {
    if (!f.endsWith('.pdn')) continue;
    const text = await fs.readFile(path.join(OUT, f), 'utf8');
    for (const m of text.matchAll(/^\[(?:White|Black) "([^"]+)"\]$/gm)) names.add(m[1]);
  }
  return [...names];
}

async function main() {
  await fs.mkdir(OUT, { recursive: true });
  const already = new Set(
    (await fs.readdir(OUT)).filter((f) => f.endsWith('.pdn')).map((f) => f.replace(/\.pdn$/, '')),
  );
  console.log(`existing players: ${already.size}`);

  const candidates = [...new Set([...(await leaderboardUsers()), ...(await existingOpponents())])];
  const queue = candidates.filter((u) => !already.has(safe(u)));
  console.log(`new players to try: ${queue.length}`);

  let total = 0;
  let done = 0;

  const worker = async () => {
    while (queue.length && done < MAX_USERS) {
      const user = queue.shift();
      if (!user) return;
      done += 1;
      const file = path.join(OUT, `${safe(user)}.pdn`);
      // Fast pre-check: the export endpoint hangs for players with no Russian games.
      let russian = -1;
      try {
        const info = await fetch(`https://lidraughts.org/api/user/${encodeURIComponent(user)}`, {
          signal: AbortSignal.timeout(20000),
        });
        if (info.ok) {
          const data = await info.json();
          russian = Number(data?.perfs?.russian?.games ?? 0);
        }
      } catch {}
      if (russian === 0) continue;
      const fetchGames = async (max) => {
        const url = `https://lidraughts.org/api/games/user/${encodeURIComponent(user)}?max=${max}&perfType=russian&moves=true&tags=true`;
        const res = await fetch(url, {
          headers: { Accept: 'application/x-draughts-pdn, text/plain' },
          signal: AbortSignal.timeout(TIMEOUT),
        });
        if (res.status === 429) return { rate: true, games: 0, text: '' };
        if (!res.ok) return { rate: false, games: 0, text: '' };
        const text = russianOnly(await res.text());
        return { rate: false, games: count(text), text };
      };
      try {
        let got = await fetchGames(PER_USER);
        if (!got.games && !got.rate) got = await fetchGames(FALLBACK);
        if (got.rate) {
          console.log('  429 — waiting 25s');
          queue.push(user);
          done -= 1;
          await sleep(25000);
          continue;
        }
        if (!got.games) continue;
        await fs.writeFile(file, got.text, 'utf8');
        total += got.games;
        console.log(`[${done}] ${user}: ${got.games} | total ${total}`);
      } catch (err) {
        console.log(`  ${user}: ${err.message}`);
      }
      await sleep(250);
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  const files = (await fs.readdir(OUT)).filter((f) => f.endsWith('.pdn')).length;
  console.log(`finished: +${total} game records, ${files} player files`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
