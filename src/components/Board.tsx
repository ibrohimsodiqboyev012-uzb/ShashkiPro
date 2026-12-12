import { useMemo, useState, useEffect, useLayoutEffect, useRef, type ReactElement } from 'react';
import {
  type Move,
  isDark,
  legalMoves,
  parseFen,
  sqName,
  B_KING,
  B_MAN,
  W_KING,
  W_MAN,
} from '../engine/rules';

interface BoardProps {
  fen: string;
  onMove?: (move: Move) => void;
  /** edit mode: called for every dark square instead of playing a move */
  onSquareClick?: (square: number) => void;
  lastMove?: Move | null;
  arrow?: { from: number; to: number } | null;
  flipped?: boolean;
  interactive?: boolean;
  dim?: boolean;
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

export function Board({
  fen,
  onMove,
  onSquareClick,
  lastMove = null,
  arrow = null,
  flipped = false,
  interactive = true,
  dim = false,
}: BoardProps) {
  const pos = useMemo(() => parseFen(fen), [fen]);
  const moves = useMemo(() => legalMoves(pos), [pos]);
  const [pending, setPending] = useState<number[]>([]);

  useEffect(() => {
    setPending([]);
  }, [fen]);

  // Har yurishda: taxtadagi farqdan dona sirpandirish, urilgan tosh va damka effektlari.
  interface Fx {
    seq: number;
    slide: { sq: number; dx: number; dy: number } | null;
    ghosts: Array<{ sq: number; piece: number }>;
    crowns: number[];
  }
  const [fx, setFx] = useState<Fx | null>(null);
  const prevBoard = useRef<Uint8Array | null>(null);
  const fxSeq = useRef(0);

  useLayoutEffect(() => {
    const board = pos.board;
    const prev = prevBoard.current;
    prevBoard.current = board;
    if (!prev) return;

    const removed: number[] = [];
    const added: number[] = [];
    const crowns: number[] = [];
    for (let sq = 0; sq < 64; sq++) {
      const a = prev[sq];
      const b = board[sq];
      if (a === b) continue;
      if (a !== 0 && b === 0) removed.push(sq);
      else if (a === 0 && b !== 0) added.push(sq);
      else if ((a === W_MAN && b === W_KING) || (a === B_MAN && b === B_KING)) crowns.push(sq);
    }
    if (!removed.length && !added.length && !crowns.length) {
      setFx(null);
      return;
    }

    const col = (sq: number) => (flipped ? 7 - (sq & 7) : sq & 7);
    const row = (sq: number) => (flipped ? sq >> 3 : 7 - (sq >> 3));
    const isWhite = (p: number) => p === W_MAN || p === W_KING;

    let slide: Fx['slide'] = null;
    let ghosts = removed;
    if (added.length === 1) {
      const to = added[0];
      const mover = board[to];
      const from = removed.find((sq) => isWhite(prev[sq]) === isWhite(mover));
      if (from !== undefined) {
        slide = { sq: to, dx: col(from) - col(to), dy: row(from) - row(to) };
        ghosts = removed.filter((sq) => sq !== from);
        // Yurish bilan damkaga chiqish: toj shu katakda porlaydi.
        const before = prev[from];
        const after = board[to];
        if ((before === W_MAN && after === W_KING) || (before === B_MAN && after === B_KING)) {
          crowns.push(to);
        }
      }
    }

    const seq = (fxSeq.current += 1);
    setFx({
      seq,
      slide,
      ghosts: ghosts.map((sq) => ({ sq, piece: prev[sq] })),
      crowns,
    });
    const timer = window.setTimeout(() => {
      setFx((cur) => (cur && cur.seq === seq ? null : cur));
    }, 320);
    return () => window.clearTimeout(timer);
  }, [pos, flipped]);

  const candidates = useMemo(() => {
    if (!pending.length) return [];
    return moves.filter((m) => pending.every((sq, i) => m.path[i] === sq));
  }, [moves, pending]);

  const targets = useMemo(() => {
    const set = new Map<number, Move>();
    for (const m of candidates) {
      const next = m.path[pending.length];
      if (next === undefined) continue;
      if (!set.has(next)) set.set(next, m);
    }
    return set;
  }, [candidates, pending.length]);

  const handleClick = (sq: number) => {
    if (!interactive) return;
    if (onSquareClick) {
      if (isDark(sq)) onSquareClick(sq);
      return;
    }
    if (!onMove) return;
    if (!pending.length) {
      if (!pos.board[sq]) return;
      if (!moves.some((m) => m.from === sq)) return;
      setPending([sq]);
      return;
    }
    const exact = candidates.find((m) => m.path.length === pending.length + 1 && m.path[pending.length] === sq);
    const continuing = candidates.filter((m) => m.path.length > pending.length + 1 && m.path[pending.length] === sq);
    if (continuing.length) {
      setPending([...pending, sq]);
      return;
    }
    if (exact) {
      onMove(exact);
      setPending([]);
      return;
    }
    if (pos.board[sq] && moves.some((m) => m.from === sq)) {
      setPending([sq]);
      return;
    }
    setPending([]);
  };

  const cells: ReactElement[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const rank = flipped ? row : 7 - row;
      const file = flipped ? 7 - col : col;
      const square = rank * 8 + file;
      const dark = isDark(square);
      if (!dark) {
        cells.push(<div key={`${row}-${col}`} className="sq sq-light" />);
        continue;
      }
      const piece = pos.board[square];
      const isSelected = pending.includes(square);
      const target = targets.get(square);
      const isLast = lastMove ? lastMove.path.includes(square) : false;
      const isLastTo = lastMove ? lastMove.to === square : false;
      const captured = lastMove?.caps.includes(square) ?? false;
      cells.push(
        <button
          key={`${row}-${col}`}
          className={[
            'sq',
            'sq-dark',
            isSelected ? 'sq-selected' : '',
            isLast ? 'sq-last' : '',
            isLastTo ? 'sq-last-to' : '',
            captured ? 'sq-captured' : '',
            target ? 'sq-target' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          onClick={() => handleClick(square)}
          aria-label={sqName(square)}
          type="button"
        >
          {piece ? (
            <span
              key={fx?.slide?.sq === square ? `p-${fx.seq}` : 'p'}
              className={[
                'piece',
                piece === W_KING || piece === 1 ? 'piece-white' : 'piece-black',
                fx?.slide?.sq === square ? 'piece-slide' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={
                fx?.slide?.sq === square
                  ? ({ '--dx': fx.slide.dx, '--dy': fx.slide.dy } as React.CSSProperties)
                  : undefined
              }
            >
              {piece === W_KING || piece === B_KING ? (
                <svg
                  viewBox="0 0 24 24"
                  className={`crown ${fx?.crowns.includes(square) ? 'crown-pop' : ''}`}
                  aria-hidden="true"
                >
                  <path d="M4 16.6h16l-1.3-7.2-4.2 2.9L12 5.4 9.5 12.3 5.3 9.4z" />
                  <rect x="4" y="17.6" width="16" height="2.2" rx="1" />
                </svg>
              ) : null}
            </span>
          ) : null}
          {target ? <span className={`dot ${target.caps.length ? 'dot-capture' : ''}`} /> : null}
        </button>,
      );
    }
  }

  const ranksOrder = flipped ? [1, 2, 3, 4, 5, 6, 7, 8] : [8, 7, 6, 5, 4, 3, 2, 1];
  const filesOrder = flipped ? [...FILES].reverse() : FILES;

  return (
    <div className={`board-wrap ${dim ? 'board-dim' : ''}`}>
      <div className="board-shell">
        <div className="board-ranks" aria-hidden="true">
          {ranksOrder.map((r) => (
            <span key={r}>{r}</span>
          ))}
        </div>
        <div className="board-grid">
          {cells}
          {fx && fx.ghosts.length ? (
            <div className="ghost-layer" aria-hidden="true">
              {fx.ghosts.map((ghost, i) => {
                const gCol = flipped ? 7 - (ghost.sq & 7) : ghost.sq & 7;
                const gRow = flipped ? ghost.sq >> 3 : 7 - (ghost.sq >> 3);
                return (
                  <span
                    key={`${fx.seq}-${i}`}
                    className="ghost-cell"
                    style={{ gridColumn: gCol + 1, gridRow: gRow + 1 }}
                  >
                    <span className={`piece ${ghost.piece === W_KING || ghost.piece === 1 ? 'piece-white' : 'piece-black'}`}>
                      {ghost.piece === W_KING || ghost.piece === B_KING ? (
                        <svg viewBox="0 0 24 24" className="crown" aria-hidden="true">
                          <path d="M4 16.6h16l-1.3-7.2-4.2 2.9L12 5.4 9.5 12.3 5.3 9.4z" />
                          <rect x="4" y="17.6" width="16" height="2.2" rx="1" />
                        </svg>
                      ) : null}
                    </span>
                  </span>
                );
              })}
            </div>
          ) : null}
          {arrow ? <ArrowLayer arrow={arrow} flipped={flipped} /> : null}
        </div>
        <div className="board-files" aria-hidden="true">
          {filesOrder.map((f) => (
            <span key={f}>{f}</span>
          ))}
        </div>
      </div>
    </div>
  );
}

function ArrowLayer({ arrow, flipped }: { arrow: { from: number; to: number }; flipped: boolean }) {
  const project = (sq: number) => {
    const file = flipped ? 7 - (sq & 7) : sq & 7;
    const rank = flipped ? sq >> 3 : 7 - (sq >> 3);
    return { x: (file + 0.5) * 12.5, y: (rank + 0.5) * 12.5 };
  };
  const a = project(arrow.from);
  const b = project(arrow.to);
  return (
    <svg className="arrow-layer" viewBox="0 0 100 100" preserveAspectRatio="none">
      <defs>
        <marker id="arrowhead" markerWidth="5" markerHeight="5" refX="3.6" refY="2.5" orient="auto">
          <path d="M0,0 L5,2.5 L0,5 z" fill="#e8b65a" />
        </marker>
      </defs>
      <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#e8b65a" strokeWidth="1.8" markerEnd="url(#arrowhead)" opacity="0.9" />
    </svg>
  );
}
