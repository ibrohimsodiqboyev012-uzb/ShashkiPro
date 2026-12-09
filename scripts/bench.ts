/* Measures how deep the engine actually gets inside the bot time budgets. */
import { parseFen } from '../src/engine/rules';
import { search } from '../src/engine/ai';

const START = 'W:Wa1,c1,e1,g1,i1,k1,m1,o1,q1,s1,u1,w1,y1:Bb2,d2,f2,h2,j2,l2,n2,p2,r2,t2,v2,x2,z2';

const positions: Array<[string, string]> = [
  ['start', START],
  [
    'opening',
    'B:Wa1,Wc1,We1,Wg1,Wd2,Wf2,Wh2,Wa3,We3,Wg3,Wb4,Wd4:Bc5,Bg5,Bb6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8',
  ],
  [
    'midgame',
    'W:Wb2,Wd2,Wf2,Wh2,Wa5,Wc5,We5,Wg5,Wd4,Wf4:Bb8,Bd8,Bf8,Bh8,Be7,Bg7,Ba3,Bc3',
  ],
  ['kings', 'W:WKa1,WKh1,Wb2,Wd2:BKb8,BKg8,Bd4,Bf4,Bh6'],
];

for (const [name, fen] of positions) {
  const pos = parseFen(fen);
  for (const timeMs of [1500, 3000, 6000]) {
    const r = search(pos, { depth: 30, timeMs });
    console.log(`${name.padEnd(8)} ${timeMs}ms -> depth ${r.depth}, nodes ${r.nodes}, ${r.score}`);
  }
}
