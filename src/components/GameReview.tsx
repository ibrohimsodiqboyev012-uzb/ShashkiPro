import { useEffect, useMemo, useRef, useState } from 'react';
import { Board } from './Board';
import { fmtScore, moveNumber } from '../lib/format';
import { judgeNote, lossBetween, lossText, moveIdea, NOTE_WORD, type Note } from '../lib/judge';
import { WHITE, parseFen, parseMove } from '../engine/rules';
import type { SavedGame } from '../lib/saved';
import type { useEngine } from '../lib/useEngine';

type Engine = ReturnType<typeof useEngine>;

interface Props {
  game: SavedGame;
  engine: Engine;
  onClose: () => void;
}

interface Analysed {
  score: number; // always from white's point of view
  best: string | null;
}

interface RowData {
  i: number;
  uci: string;
  note: Note;
  delta: number;
  best: string | null;
  evalText: string;
  ready: boolean;
}

const NOTE_CLASS: Record<string, string> = {
  '!!': 'a-best',
  '★': 'a-best',
  '✓': 'a-good',
  '?!': 'a-inacc',
  '?': 'a-mistake',
  '??': 'a-blunder',
};

export function GameReview({ game, engine, onClose }: Props) {
  const [evals, setEvals] = useState<Analysed[]>([]);
  const [ply, setPly] = useState(game.fens.length - 1);
  const [busy, setBusy] = useState(true);
  const engineRef = useRef(engine);
  engineRef.current = engine;
  const cancelled = useRef(false);

  useEffect(() => {
    cancelled.current = false;
    setEvals([]);
    setBusy(true);
    setPly(game.fens.length - 1);
    (async () => {
      const out: Analysed[] = [];
      for (let i = 0; i < game.fens.length; i++) {
        if (cancelled.current) return;
        const fen = game.fens[i];
        const res = await engineRef.current.analyze(fen, 10, 650);
        if (cancelled.current) return;
        const turn = parseFen(fen).turn;
        out.push({ score: turn === WHITE ? res.score : -res.score, best: res.move });
        setEvals([...out]);
      }
      if (!cancelled.current) setBusy(false);
    })();
    return () => {
      cancelled.current = true;
    };
  }, [game.id, game.fens]);

  const rows = useMemo<RowData[]>(() => {
    return game.moves.map((uci, i) => {
      const before = evals[i];
      const after = evals[i + 1];
      if (!before || !after) {
        return { i, uci, note: '', delta: 0, best: before?.best ?? null, evalText: '', ready: false };
      }
      const whiteToMove = i % 2 === 0;
      const beforeMover = whiteToMove ? before.score : -before.score;
      const afterMover = whiteToMove ? -after.score : after.score;
      const loss = lossBetween(beforeMover, afterMover);
      return {
        i,
        uci,
        note: judgeNote(loss, before.best === uci),
        delta: -loss,
        best: before.best,
        evalText: fmtScore(after.score),
        ready: true,
      };
    });
  }, [game.moves, evals]);

  const mistakes = rows.filter((r) => r.ready && (r.note === '?' || r.note === '??'));
  const inaccuracies = rows.filter((r) => r.ready && r.note === '?!');
  const blunders = [...mistakes].sort((a, b) => a.delta - b.delta).slice(0, 3);
  const biggest = blunders[0];
  const bySide = { white: 0, black: 0 };
  for (const r of [...mistakes, ...inaccuracies]) {
    if (r.i % 2 === 0) bySide.white++;
    else bySide.black++;
  }
  const index = Math.min(ply, game.fens.length - 1);
  const lastMove =
    index > 0 ? parseMove(parseFen(game.fens[index - 1]), game.moves[index - 1]) : null;
  const progress = Math.round((evals.length / Math.max(1, game.fens.length)) * 100);
  const finalEval = evals.length ? evals[evals.length - 1].score : 0;
  const movesRef = useRef<HTMLDivElement | null>(null);

  // Joriy (oxirgi) yurish ro'yxatda doim ko'rinib tursin.
  useEffect(() => {
    const box = movesRef.current;
    if (!box) return;
    const row = box.querySelector<HTMLElement>('.review-row.current');
    if (!row) return;
    const boxRect = box.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    if (rowRect.top < boxRect.top) box.scrollTop -= boxRect.top - rowRect.top + 8;
    else if (rowRect.bottom > boxRect.bottom) box.scrollTop += rowRect.bottom - boxRect.bottom + 8;
  }, [index, rows.length, busy]);

  return (
    <div className="review">
      <div className="card review-head">
        <div>
          <h3 style={{ marginBottom: 4 }}>Ustoz tahlili</h3>
          <p className="small muted" style={{ margin: 0 }}>
            {new Date(game.date).toLocaleString()} ·{' '}
            {game.level === 0 ? '2 kishilik' : `daraja ${game.level}`} · {game.moves.length} yurish
            {game.result ? ` · ${game.result}` : ''} · yakuniy baho {fmtScore(finalEval)}
          </p>
        </div>
        <button className="btn" onClick={onClose}>
          Yopish
        </button>
      </div>

      {busy ? (
        <div className="card">
          <div className="spread" style={{ marginBottom: 8 }}>
            <span className="small">Dvigatel har bir pozitsiyani tekshiryapti…</span>
            <span className="tiny muted">
              {evals.length}/{game.fens.length}
            </span>
          </div>
          <div className="progress-line">
            <i style={{ width: `${progress}%` }} />
          </div>
        </div>
      ) : null}

      <div className="review-grid">
        <div>
          <Board fen={game.fens[index]} lastMove={lastMove} interactive={false} />
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn" onClick={() => setPly(0)}>
              ⏮
            </button>
            <button className="btn" onClick={() => setPly(Math.max(0, index - 1))}>
              ‹
            </button>
            <button className="btn" onClick={() => setPly(Math.min(game.moves.length, index + 1))}>
              ›
            </button>
            <button className="btn" onClick={() => setPly(game.moves.length)}>
              ⏭
            </button>
            <span className="tiny muted">
              {index}/{game.moves.length} yurish
            </span>
          </div>
        </div>

        <div className="card">
          <h3>Yurishlar va baho</h3>
          <div className="review-moves" ref={movesRef}>
            {rows.map((r) => (
              <button
                key={r.i}
                className={`review-row ${r.i === index - 1 ? 'current' : ''}`}
                onClick={() => setPly(r.i + 1)}
              >
                <span className="num">{r.i % 2 === 0 ? moveNumber(r.i) : ''}</span>
                <span className="mono">{r.uci}</span>
                <span className={`annot ${NOTE_CLASS[r.note] ?? ''}`}>{r.note}</span>
                <span className="tiny muted eval">{r.evalText || '…'}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="card">
        <h3>Ustoz xulosasi</h3>
        {busy && !rows.some((r) => r.ready) ? (
          <p className="small muted" style={{ margin: 0 }}>
            Tahlil tugagach xulosa chiqadi.
          </p>
        ) : mistakes.length === 0 ? (
          <p className="small" style={{ margin: 0 }}>
            Qo‘pol xato topilmadi — partiya bir maromda o‘ynalgan. Yakuniy baho {fmtScore(finalEval)}.
          </p>
        ) : (
          <>
            <p className="small" style={{ marginTop: 0 }}>
              {mistakes.length} xato, {inaccuracies.length} noaniqlik — oq tomonda {bySide.white}, qora tomonda{' '}
            {bySide.black}. Eng katta yo‘qotishlar:
            </p>
            <ul className="small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
              {blunders.map((b) => (
                <li key={b.i}>
                  {moveNumber(b.i)} yurishda <b className="mono">{b.uci}</b> o‘rniga{' '}
                  <b className="mono">{b.best ?? '—'}</b> — {lossText(b.delta)} ({NOTE_WORD[b.note] ?? 'xato'}).
                </li>
              ))}
            </ul>
            {biggest && biggest.best
              ? (() => {
                  const fen = game.fens[biggest.i];
                  const bestIdea = moveIdea(fen, biggest.best);
                  const playedIdea = moveIdea(fen, biggest.uci);
                  const same = bestIdea === playedIdea;
                  return (
                    <p className="small" style={{ marginBottom: 0 }}>
                      Eng kattasi: <b className="mono">{biggest.uci}</b> o‘rniga{' '}
                      <b className="mono">{biggest.best}</b> —{' '}
                      {same ? (
                        <>
                          ikkalasi ham {playedIdea}, farq faqat keyingi davomda: bu {lossText(biggest.delta)}{' '}
                          turadi.
                        </>
                      ) : (
                        <>
                          {bestIdea}. Sizning yurishingiz: {playedIdea}.
                        </>
                      )}
                    </p>
                  );
                })()
              : null}
          </>
        )}
      </div>
    </div>
  );
}

