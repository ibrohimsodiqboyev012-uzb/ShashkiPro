import { useEffect, useRef, useState, useCallback } from 'react';
import { moveNotation, parseFen } from '../engine/rules';
import { search } from '../engine/ai';

export interface EngineResult {
  move: string | null;
  score: number;
  pv: string[];
  depth: number;
  nodes: number;
  time: number;
}

interface Request {
  id: number;
  fen: string;
  depth: number;
  timeMs?: number;
  weak?: number;
}

export function useEngine() {
  const workerRef = useRef<Worker | null>(null);
  const pending = useRef(new Map<number, (r: EngineResult) => void>());
  const counter = useRef(0);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('../engine/worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<{ id: number } & EngineResult>) => {
        const resolve = pending.current.get(e.data.id);
        if (resolve) {
          pending.current.delete(e.data.id);
          resolve(e.data);
        }
      };
      worker.onerror = () => setReady(false);
      workerRef.current = worker;
      setReady(true);
    } catch {
      setReady(false);
    }
    return () => {
      worker?.terminate();
      workerRef.current = null;
    };
  }, []);

  const analyze = useCallback(async (fen: string, depth = 6, timeMs = 1200, weak = 0): Promise<EngineResult> => {
    const worker = workerRef.current;
    if (worker) {
      return new Promise<EngineResult>((resolve) => {
        const id = ++counter.current;
        pending.current.set(id, resolve);
        const req: Request = { id, fen, depth, timeMs, weak };
        worker.postMessage(req);
      });
    }
    const started = performance.now();
    const result = search(parseFen(fen), { depth, timeMs, weak });
    return {
      move: result.move ? moveNotation(result.move) : null,
      score: result.score,
      pv: result.pv.map(moveNotation),
      depth: result.depth,
      nodes: result.nodes,
      time: performance.now() - started,
    };
  }, []);

  return { analyze, ready };
}
