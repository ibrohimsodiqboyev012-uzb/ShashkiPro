import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Board } from './Board';
import { GameReview } from './GameReview';
import { LEVELS } from '../engine/ai';
import { fmtScore } from '../lib/format';
import { explainMistake, judgeNote, LIMITS, lossBetween, moveIdea } from '../lib/judge';
import { loadGames, pushGame, removeGame, LIMIT, type SavedGame } from '../lib/saved';
import {
  type Move,
  BLACK,
  START_FEN,
  WHITE,
  B_MAN,
  W_MAN,
  applyMove,
  gameStatus,
  legalMoves,
  moveNotation,
  parseFen,
  parseMove,
  toFen,
} from '../engine/rules';
import type { useEngine } from '../lib/useEngine';

type Engine = ReturnType<typeof useEngine>;

interface Hist {
  uci: string;
  note: string;
  fen: string;
  mv: Move;
}

/** Start position with black to move — used when the black side opens a hotseat game. */
const BLACK_START_FEN = `B${START_FEN.slice(1)}`;

const NOTE_CLASS: Record<string, string> = {
  '!!': 'a-best',
  '★': 'a-best',
  '✓': 'a-good',
  '?!': 'a-inacc',
  '?': 'a-mistake',
  '??': 'a-blunder',
};

export function Play({
  engine,
  onLive,
  externalArrow = null,
}: {
  engine: Engine;
  onLive?: (state: { fen: string; moves: string[]; side: 'white' | 'black' }) => void;
  externalArrow?: { from: number; to: number } | null;
}) {
  const [level, setLevel] = useState(3);
  const [twoPlayer, setTwoPlayer] = useState(false);
  const [side, setSide] = useState<'white' | 'black'>('white');
  const [fen, setFen] = useState(START_FEN);
  const [history, setHistory] = useState<Hist[]>([]);
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [thinking, setThinking] = useState(false);
  const [evalScore, setEvalScore] = useState(0);
  const [evalDepth, setEvalDepth] = useState(0);
  const [coach, setCoach] = useState(true);
  const [tip, setTip] = useState<{ text: string; arrow?: { from: number; to: number } } | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [hintArrow, setHintArrow] = useState<{ from: number; to: number } | null>(null);
  const [games, setGames] = useState<SavedGame[]>(() => loadGames());
  const [reviewId, setReviewId] = useState<string | null>(null);
  const quiet = useRef(0);
  const savedRef = useRef(false);

  const pos = useMemo(() => parseFen(fen), [fen]);
  const review = games.find((g) => g.id === reviewId) ?? null;
  const myColor = side === 'white' ? WHITE : BLACK;
  const arrow = hintArrow ?? tip?.arrow ?? externalArrow ?? null;
  const levelForSave = twoPlayer ? 0 : level;
  const flipped = side === 'black';
  const beginFen = twoPlayer && flipped ? BLACK_START_FEN : START_FEN;

  useEffect(() => {
    onLive?.({ fen, moves: history.map((h) => h.uci), side });
  }, [fen, history, side, onLive]);

  const moves = useMemo(() => legalMoves(pos), [pos]);
  const capturesForced = moves.length > 0 && moves[0].caps.length > 0;

  // A multi-capture that wins material is a combination worth pointing out.
  const comboLength = useMemo(() => {
    if (result || thinking || pos.turn !== myColor) return 0;
    let best = 0;
    for (const m of moves) if (m.caps.length > best) best = m.caps.length;
    return best >= 3 ? best : 0;
  }, [moves, pos.turn, myColor, result, thinking]);

  const saveGame = useCallback(
    (finalResult: string | null, list: Hist[], lvl: number, force = false): SavedGame | null => {
      if (list.length < 4) return null;
      if (!force && savedRef.current) return null;
      if (!force) savedRef.current = true;
      const game: SavedGame = {
        id: `${Date.now()}-${list.length}`,
        date: Date.now(),
        level: lvl,
        moves: list.map((h) => h.uci),
        fens: [beginFen, ...list.map((h) => h.fen)],
        result: finalResult,
      };
      setGames(pushGame(game));
      return game;
    },
    [beginFen],
  );

  const commit = (base: ReturnType<typeof parseFen>, move: Move, note: string) => {
    const piece = base.board[move.from];
    const isMan = piece === W_MAN || piece === B_MAN;
    quiet.current = move.caps.length || isMan ? 0 : quiet.current + 1;
    const next = applyMove(base, move);
    setFen(toFen(next));
    setLastMove(move);
    setHistory((h) => [...h, { uci: moveNotation(move), note, fen: toFen(next), mv: move }]);
    setTip(null);
    setHintArrow(null);
  };

  // bot replies — the engine thinks first, and the answer never lands instantly
  useEffect(() => {
    if (result || review || twoPlayer) return;
    const current = parseFen(fen);
    if (current.turn === myColor) return;
    let cancelled = false;
    setThinking(true);
    const cfg = LEVELS[level - 1];
    const started = performance.now();
    engine
      .analyze(fen, cfg.depth, cfg.timeMs, cfg.weak)
      .then(async (res) => {
        const wait = Math.max(0, (cfg.minMs ?? 600) - (performance.now() - started));
        if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
        if (cancelled) return;
        const move = res.move ? parseMove(current, res.move) : null;
        if (!move) {
          setResult('Bot yurish topa olmadi — durang.');
          setThinking(false);
          return;
        }
        commit(current, move, '');
        setEvalScore(-res.score);
        setEvalDepth(res.depth);
        setThinking(false);
      })
      .catch(() => setThinking(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, level, result, review, myColor, twoPlayer]);

  // game status
  useEffect(() => {
    const st = gameStatus(parseFen(fen), quiet.current);
    if (st.over) {
      const who = st.result === 'draw' ? 'Durang' : st.result === 'white' ? 'Oq yutdi' : 'Qora yutdi';
      setResult(`${who} — ${st.reason}`);
    }
  }, [fen]);

  // save the finished game once
  useEffect(() => {
    if (result) saveGame(result, history, levelForSave);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  const onPlayerMove = (move: Move) => {
    if (thinking || result || review) return;
    if (!twoPlayer && parseFen(fen).turn !== myColor) return;
    const baseFen = fen;
    const base = parseFen(baseFen);
    const played = moveNotation(move);
    commit(base, move, '');
    const afterFen = toFen(applyMove(base, move));
    // deeper than the bot's own search: shallow scores make every move look equal
    const depth = 9;
    const ms = twoPlayer ? 600 : 700;
    Promise.all([engine.analyze(baseFen, depth, ms), engine.analyze(afterFen, depth, ms)])
      .then(([pre, post]) => {
        const loss = lossBetween(pre.score, post.score);
        const onlyMove = legalMoves(base).length <= 1;
        const isBest = pre.move === played;
        const note = judgeNote(loss, isBest, onlyMove);
        const turnAfter = parseFen(afterFen).turn;
        setEvalScore(turnAfter === WHITE ? post.score : -post.score);
        setEvalDepth(post.depth);
        setHistory((h) => h.map((e, i) => (i === h.length - 1 ? { ...e, note } : e)));
        if (twoPlayer) return; // hotseat: marks stay, but no coach pop-ups
        if (!coach) return;
        if (!onlyMove && loss >= LIMITS.good && pre.move && pre.move !== played) {
          const best = parseMove(base, pre.move);
          setTip({
            text: explainMistake({ fen: baseFen, played, best: pre.move, loss, note, pv: pre.pv }),
            arrow: best ? { from: best.from, to: best.to } : undefined,
          });
        } else if (isBest && pre.score >= 300) {
          setTip({ text: `${played} — eng kuchli davom: ${moveIdea(baseFen, played)}.` });
        }
      })
      .catch(() => undefined);
  };

  const startGame = (nextSide: 'white' | 'black', hotseat = twoPlayer) => {
    saveGame(result, history, levelForSave);
    savedRef.current = false;
    quiet.current = 0;
    setSide(nextSide);
    setFen(hotseat && nextSide === 'black' ? BLACK_START_FEN : START_FEN);
    setHistory([]);
    setLastMove(null);
    setResult(null);
    setEvalScore(0);
    setEvalDepth(0);
    setTip(null);
    setHintArrow(null);
  };

  const reset = () => startGame(side);

  const undo = () => {
    if (!history.length) return;
    const step = twoPlayer ? 1 : 2;
    const keep = history.length >= step ? history.slice(0, -step) : [];
    gotoPly(keep.length);
  };

  const gotoPly = (keepCount: number) => {
    const keep = history.slice(0, keepCount);
    const target = keep.length ? keep[keep.length - 1].fen : beginFen;
    quiet.current = 0;
    setHistory(keep);
    setFen(target);
    setLastMove(keep.length ? keep[keep.length - 1].mv : null);
    setResult(null);
    setTip(null);
    setHintArrow(null);
    setEvalDepth(0);
    // refresh the eval bar for the position we jumped to
    engine
      .analyze(target, 6, 400)
      .then((res) => {
        const turn = parseFen(target).turn;
        setEvalScore(turn === WHITE ? res.score : -res.score);
        setEvalDepth(res.depth);
      })
      .catch(() => undefined);
  };

  const hint = async () => {
    const res = await engine.analyze(fen, 10, 1500);
    if (!res.move) return;
    const move = parseMove(pos, res.move);
    if (move) setHintArrow({ from: move.from, to: move.to });
    setTip({ text: `Ustoz maslahati: ${res.move} (baho ${fmtScore(res.score)}, chuqurlik ${res.depth})` });
  };

  const analyseCurrent = () => {
    const game = saveGame(result, history, levelForSave, true);
    if (game) setReviewId(game.id);
  };

  // the bar always reads from the player's own point of view
  const shownEval = twoPlayer || side === 'white' ? evalScore : -evalScore;
  const scoreText = fmtScore(shownEval);
  const share = 100 / (1 + Math.pow(10, -shownEval / 400));
  const barStyle = { height: `${share}%`, '--share': `${share}%` } as React.CSSProperties;
  const levelInfo = LEVELS[level - 1];
  const pairs: Array<{ n: number; w?: Hist; b?: Hist; wi: number; bi: number }> = [];
  history.forEach((h, i) => {
    const n = Math.floor(i / 2);
    if (!pairs[n]) pairs[n] = { n: n + 1, wi: i, bi: i + 1 };
    if (i % 2 === 0) pairs[n].w = h;
    else pairs[n].b = h;
  });

  if (review) {
    return (
      <GameReview
        game={review}
        engine={engine}
        onClose={() => setReviewId(null)}
      />
    );
  }

  return (
    <div className="play-layout">
      <div className="evalbar" title={`Baholash shkalasi (${side === 'white' ? 'oq' : 'qora'} tomondan)`}>
        <div className="white-part" style={barStyle} />
        <span className="eval-num">{scoreText}</span>
      </div>

      <div className="board-col">
        <div className="spread">
          <div className="player-card" style={{ flex: 1 }}>
            <div className={`avatar ${twoPlayer ? '' : 'bot'}`}>
              {twoPlayer ? (flipped ? '●' : '○') : 'AI'}
            </div>
            <div>
              <div style={{ fontWeight: 700 }}>
                {twoPlayer ? (flipped ? 'Oq o‘yinchi' : 'Qora o‘yinchi') : levelInfo.name}
                {twoPlayer ? null : <span className="tag">{levelInfo.elo}</span>}
              </div>
              <div className="tiny muted">
                {twoPlayer
                  ? pos.turn === (flipped ? WHITE : BLACK)
                    ? 'Yurish navbati sizda'
                    : 'Kutmoqda'
                  : thinking
                    ? 'Chuqur o‘ylayapti — kombinatsiya qidirmoqda…'
                    : evalDepth
                      ? `Oxirgi hisob: chuqurlik ${evalDepth}`
                      : 'Minimax + Alpha-Beta'}
              </div>
            </div>
          </div>
          <div className="chip">
            {twoPlayer
              ? pos.turn === WHITE
                ? 'Oq yuradi'
                : 'Qora yuradi'
              : thinking
                ? 'O‘ylayapti…'
                : engine.ready
                  ? 'Tayyor'
                  : 'Hisoblash'}
          </div>
        </div>

        <Board
          fen={fen}
          onMove={onPlayerMove}
          lastMove={lastMove}
          arrow={arrow}
          flipped={flipped}
          interactive={!thinking && !result && (twoPlayer || pos.turn === myColor)}
        />

        {comboLength >= 3 && !result ? (
          <div className="combo">
            Kombinatsiya imkoniyati bor — ketma-ket {comboLength} tosh urish mumkin. Uni toping!
          </div>
        ) : null}

        <div className="player-card">
          <div className="avatar">{twoPlayer ? (flipped ? '○' : '●') : 'S'}</div>
          <div>
            <div style={{ fontWeight: 700 }}>
              {twoPlayer ? (flipped ? 'Qora o‘yinchi' : 'Oq o‘yinchi') : 'Siz'}
            </div>
            <div className="tiny muted">
              {twoPlayer
                ? pos.turn === (flipped ? BLACK : WHITE)
                  ? 'Yurish navbati sizda'
                  : 'Kutmoqda'
                : side === 'white'
                  ? 'Oq toshlar'
                  : 'Qora toshlar'}
            </div>
          </div>
          {capturesForced && !result ? <span className="chip" style={{ marginLeft: 'auto' }}>Majburiy urish!</span> : null}
        </div>
      </div>

      <div className="side">
        <div className="card">
          <h3>Rejim</h3>
          <div className="side-pick">
            <button
              className={!twoPlayer ? 'active' : ''}
              onClick={() => {
                if (!twoPlayer) return;
                setTwoPlayer(false);
                startGame('white', false);
              }}
            >
              AI bilan
            </button>
            <button
              className={twoPlayer ? 'active' : ''}
              onClick={() => {
                if (twoPlayer) return;
                setTwoPlayer(true);
                startGame('white', true);
              }}
            >
              2 kishilik
            </button>
          </div>
          {twoPlayer ? (
            <p className="tiny muted" style={{ marginBottom: 0 }}>
              Navbat bilan yuring: oq, keyin qora. Baho va tahlil ikkala yurishdan keyin yangilanadi.
            </p>
          ) : null}
        </div>

        <div className="card">
          <h3>Daraja</h3>
          <div className="levels">
            {LEVELS.map((l) => (
              <button key={l.id} className={l.id === level ? 'active' : ''} onClick={() => setLevel(l.id)}>
                <b>{l.id}</b>
                {l.elo.replace('~', '')}
              </button>
            ))}
          </div>
          <div className="side-pick">
            <span className="tiny muted">{twoPlayer ? 'Pastda o‘ynayman:' : 'Men o‘ynayman:'}</span>
            <button
              className={side === 'white' ? 'active' : ''}
              onClick={() => {
                if (side === 'white') return;
                startGame('white');
              }}
            >
              ● Oq
            </button>
            <button
              className={side === 'black' ? 'active' : ''}
              onClick={() => {
                if (side === 'black') return;
                startGame('black');
              }}
            >
              ○ Qora
            </button>
          </div>
          {twoPlayer && side === 'black' ? (
            <p className="tiny muted" style={{ marginTop: 8, marginBottom: 0 }}>
              Doska qora tomondan burildi va o‘yinni qora boshlaydi.
            </p>
          ) : null}
          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn btn-primary" onClick={reset}>
              Yangi o‘yin
            </button>
            <button className="btn" onClick={undo} disabled={!history.length || thinking}>
              Orqaga
            </button>
            <button className="btn" onClick={hint} disabled={thinking || !!result}>
              Maslahat
            </button>
            <button className="btn" onClick={analyseCurrent} disabled={history.length < 2 || thinking}>
              Tahlil
            </button>
          </div>
          <label className="row small muted" style={{ marginTop: 12, cursor: 'pointer' }}>
            <input type="checkbox" checked={coach} onChange={(e) => setCoach(e.target.checked)} />
            Ustoz rejimi (xatoni ko‘rsatadi)
          </label>
        </div>

        {tip ? <div className="tip">{tip.text}</div> : null}
        {result ? <div className="result">{result}</div> : null}

        <div className="card">
          <div className="spread" style={{ marginBottom: 10 }}>
            <h3 style={{ margin: 0 }}>Yurishlar</h3>
            <span className="tiny muted">
              baho {scoreText}
              {evalDepth ? ` · chuqurlik ${evalDepth}` : ''}
            </span>
          </div>
          <p className="tiny muted" style={{ marginTop: -4 }}>
            Yurish ustiga bosing — o‘yin o‘sha pozitsiyaga qaytadi.
          </p>
          {pairs.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>
              O‘yinni boshlash uchun oq toshni bosing.
            </p>
          ) : (
            <div className="moves">
              {pairs.map((p) => (
                <MoveRow
                  key={p.n}
                  pair={p}
                  lastIndex={history.length - 1}
                  onJump={(idx) => gotoPly(idx + 1)}
                />
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <div className="spread" style={{ marginBottom: 10 }}>
            <h3 style={{ margin: 0 }}>Saqlangan partiyalar</h3>
            <span className="tiny muted">
              {games.length}/{LIMIT}
            </span>
          </div>
          {games.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>
              Har tugagan partiya avtomatik saqlanadi — oxirgi {LIMIT} tasi qoladi, eng eskisi o‘chadi.
            </p>
          ) : (
            <div className="games">
              {games.map((g) => (
                <div key={g.id} className="game-item">
                  <div className="gi-main">
                    <b>
                      {g.level === 0 ? '2 kishilik' : `Daraja ${g.level}`} · {g.moves.length} yurish
                    </b>
                    <span className="tiny muted">
                      {new Date(g.date).toLocaleString()} {g.result ? `· ${g.result}` : ''}
                    </span>
                  </div>
                  <button className="btn btn-mini" onClick={() => setReviewId(g.id)}>
                    Tahlil
                  </button>
                  <button
                    className="btn btn-mini"
                    title="O‘chirish"
                    onClick={() => setGames(removeGame(g.id))}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <h3>Qoidalar eslatmasi</h3>
          <ul className="small muted" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
            <li>Urish majburiy, lekin qaysi zarbni tanlash erkin.</li>
            <li>Oddiy tosh faqat oldinga yuradi, orqaga ham uradi.</li>
            <li>Damka uzoqqa yuradi va uzoqdan uradi.</li>
            <li>Damka bo‘lish jarayonida zarb davom etadi.</li>
            <li>Pobitye (o‘lgan) toshlar yurish oxirigacha doskada turadi.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}

function MoveRow({
  pair,
  lastIndex,
  onJump,
}: {
  pair: { n: number; w?: Hist; b?: Hist; wi: number; bi: number };
  lastIndex: number;
  onJump: (index: number) => void;
}) {
  const cell = (h: Hist | undefined, index: number) => {
    if (!h) return <span />;
    return (
      <button
        className={`mv ${index === lastIndex ? 'current' : ''}`}
        onClick={() => onJump(index)}
        title="Shu pozitsiyaga qaytish"
      >
        {h.uci}
        {h.note ? <span className={`annot ${NOTE_CLASS[h.note] ?? ''}`}>{h.note}</span> : null}
      </button>
    );
  };
  return (
    <>
      <span className="num">{pair.n}.</span>
      {cell(pair.w, pair.wi)}
      {cell(pair.b, pair.bi)}
    </>
  );
}
