/// <reference lib="webworker" />
import { moveNotation, parseFen } from './rules';
import { search } from './ai';

self.onmessage = (event: MessageEvent<{ id: number; fen: string; depth: number; timeMs?: number; weak?: number }>) => {
  const { id, fen, depth, timeMs, weak } = event.data;
  const started = performance.now();
  try {
    const result = search(parseFen(fen), { depth, timeMs, weak });
    postMessage({
      id,
      move: result.move ? moveNotation(result.move) : null,
      score: result.score,
      pv: result.pv.map(moveNotation),
      depth: result.depth,
      nodes: result.nodes,
      time: performance.now() - started,
    });
  } catch (err) {
    postMessage({ id, move: null, score: 0, pv: [], depth: 0, nodes: 0, time: 0, error: String(err) });
  }
};
