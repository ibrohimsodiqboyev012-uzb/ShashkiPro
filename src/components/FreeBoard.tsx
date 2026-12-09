import { useEffect, useMemo, useState } from 'react';
import { Board } from './Board';
import { fmtScore } from '../lib/format';
import {
  type Move,
  B_KING,
  B_MAN,
  BLACK,
  START_FEN,
  WHITE,
  W_KING,
  W_MAN,
  applyMove,
  legalMoves,
  parseFen,
  parseMove,
  toFen,
} from '../engine/rules';
import type { useEngine } from '../lib/useEngine';

type Engine = ReturnType<typeof useEngine>;
type Brush = 'white' | 'whiteKing' | 'black' | 'blackKing' | 'erase' | null;

const PIECE: Record<string, number> = { white: W_MAN, whiteKing: W_KING, black: B_MAN, blackKing: B_KING };

const TOOLS: Array<{ id: Exclude<Brush, null>; label: string }> = [
  { id: 'white', label: 'Oq oddiy' },
  { id: 'whiteKing', label: 'Oq damka' },
  { id: 'black', label: 'Qora oddiy' },
  { id: 'blackKing', label: 'Qora damka' },
  { id: 'erase', label: 'O‘chirish' },
];

interface Best {
  move: string;
  score: number;
  depth: number;
  pv: string[];
}

/**
 * Free board: put any pieces on any dark square, then ask the engine for the
 * best move. Also lets you load a FEN to analyse a position from a photo,
 * a book or a game.
 */
export function FreeBoard({
  engine,
  onLive,
}: {
  engine: Engine;
  onLive?: (state: { fen: string; moves: string[]; side: 'white' | 'black' }) => void;
}) {
  const [pos, setPos] = useState(() => parseFen(START_FEN));
  const [brush, setBrush] = useState<Brush>(null);
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [arrow, setArrow] = useState<{ from: number; to: number } | null>(null);
  const [best, setBest] = useState<Best | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fenText, setFenText] = useState('');

  const fen = useMemo(() => toFen(pos), [pos]);
  const moves = useMemo(() => legalMoves(pos), [pos]);

  useEffect(() => {
    onLive?.({
      fen,
      moves: lastMove ? [lastMove.from + '-' + lastMove.to] : [],
      side: pos.turn === WHITE ? 'white' : 'black',
    });
  }, [fen, pos.turn, lastMove, onLive]);

  const counts = useMemo(() => {
    let w = 0;
    let b = 0;
    for (const p of pos.board) {
      if (p === W_MAN || p === W_KING) w++;
      else if (p === B_MAN || p === B_KING) b++;
    }
    return { w, b };
  }, [pos]);

  const clearAnalysis = () => {
    setBest(null);
    setArrow(null);
    setNote(null);
  };

  const place = (square: number) => {
    if (!brush) return;
    const board = new Uint8Array(pos.board);
    board[square] = brush === 'erase' ? 0 : PIECE[brush];
    setPos({ board, turn: pos.turn });
    clearAnalysis();
  };

  const onMove = (move: Move) => {
    setPos(applyMove(pos, move));
    setLastMove(move);
    clearAnalysis();
  };

  const toggleTurn = () => {
    setPos({ board: new Uint8Array(pos.board), turn: pos.turn === WHITE ? BLACK : WHITE });
    clearAnalysis();
  };

  const analyse = async () => {
    if (busy) return;
    setBusy(true);
    clearAnalysis();
    try {
      const res = await engine.analyze(fen, 12, 1600);
      const mv = res.move ? parseMove(pos, res.move) : null;
      if (!res.move || !mv) {
        setNote('Bu pozitsiyada qonuniy yurish yo‘q — toshlarni tekshiring.');
        return;
      }
      setBest({ move: res.move, score: res.score, depth: res.depth, pv: res.pv });
      setArrow({ from: mv.from, to: mv.to });
    } catch {
      setNote('Tahlil ishlamadi, qayta urinib ko‘ring.');
    } finally {
      setBusy(false);
    }
  };

  const loadFen = () => {
    const text = fenText.trim();
    if (!text) return;
    setPos(parseFen(text));
    setLastMove(null);
    setBrush(null);
    setFenText('');
    clearAnalysis();
  };

  return (
    <div className="free-layout">
      <div className="board-col">
        <div className="spread">
          <div className="player-card" style={{ flex: 1 }}>
            <div className="avatar bot">∑</div>
            <div>
              <div style={{ fontWeight: 700 }}>{brush ? 'Tosh qo‘yish' : 'Erkin doska'}</div>
              <div className="tiny muted">
                {brush
                  ? 'Katakni bosing — tosh shu yerga tushadi.'
                  : pos.turn === WHITE
                    ? 'Oq toshlar yuradi'
                    : 'Qora toshlar yuradi'}
              </div>
            </div>
          </div>
          <div className="chip">
            Oq {counts.w} · Qora {counts.b}
          </div>
        </div>

        <Board
          fen={fen}
          onMove={brush ? undefined : onMove}
          onSquareClick={brush ? place : undefined}
          lastMove={lastMove}
          arrow={arrow}
          interactive={!busy}
        />

        <div className="player-card">
          <code style={{ fontSize: 11.5, wordBreak: 'break-all' }}>{fen}</code>
        </div>
      </div>

      <div className="side">
        <div className="card">
          <h3>Tosh qo‘yish</h3>
          <div className="palette">
            {TOOLS.map((t) => (
              <button
                key={t.id}
                className={`pal-btn ${brush === t.id ? 'active' : ''}`}
                title={t.label}
                aria-label={t.label}
                onClick={() => setBrush(brush === t.id ? null : t.id)}
              >
                {t.id === 'erase' ? (
                  <span className="pal-erase">×</span>
                ) : (
                  <span className={`pal-dot ${t.id.startsWith('white') ? 'white' : 'black'}`}>
                    {t.id.endsWith('King') ? <span className="pal-crown">♛</span> : null}
                  </span>
                )}
              </button>
            ))}
          </div>
          <p className="tiny muted" style={{ marginBottom: 10 }}>
            Toshni tanlab, doskadagi istalgan qora katakka bosing. Yana bosilsa ustiga qo‘yiladi,
            «×» bilan o‘chirasiz.
          </p>
          <div className="row">
            <button className={`btn btn-mini ${brush === null ? 'btn-primary' : ''}`} onClick={() => setBrush(null)}>
              Yurish rejimi
            </button>
            <button className="btn btn-mini" onClick={toggleTurn}>
              Navbat: {pos.turn === WHITE ? 'oq' : 'qora'}
            </button>
          </div>
        </div>

        <div className="card">
          <h3>Tahlil</h3>
          <button className="btn btn-primary" onClick={() => void analyse()} disabled={busy} style={{ width: '100%' }}>
            {busy ? 'O‘ylanmoqda…' : 'Eng yaxshi yurishni topish'}
          </button>
          {best ? (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontWeight: 700 }}>
                {best.move} <span className="muted small">· baho {fmtScore(best.score)}</span>
              </div>
              <div className="tiny muted">Chuqurlik {best.depth}</div>
              {best.pv.length > 1 ? (
                <div className="tiny muted" style={{ marginTop: 4 }}>
                  Davom: {best.pv.slice(0, 6).join(' ')}
                </div>
              ) : null}
            </div>
          ) : null}
          {note ? <p className="small muted" style={{ marginBottom: 0 }}>{note}</p> : null}
          <p className="tiny muted" style={{ marginTop: 10, marginBottom: 0 }}>
            Yurishlar: {moves.length} ta qonuniy davom topildi.
          </p>
        </div>

        <div className="card">
          <h3>FEN yuklash</h3>
          <input
            className="fen-input"
            placeholder="W:Wa1,c3:Kd4:Bb8…"
            value={fenText}
            onChange={(e) => setFenText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') loadFen();
            }}
          />
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn btn-mini btn-primary" onClick={loadFen}>
              Yuklash
            </button>
            <button
              className="btn btn-mini"
              onClick={() => {
                setPos(parseFen(START_FEN));
                setLastMove(null);
                clearAnalysis();
              }}
            >
              Boshlang‘ich
            </button>
            <button
              className="btn btn-mini"
              onClick={() => {
                setPos({ board: new Uint8Array(64), turn: WHITE });
                setLastMove(null);
                clearAnalysis();
              }}
            >
              Tozalash
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
