import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Board } from './Board';
import { GameReview } from './GameReview';
import { LEVELS } from '../engine/ai';
import { fmtScore } from '../lib/format';
import { explainMistake, judgeNote, LIMITS, lossBetween, moveIdea } from '../lib/judge';
import { loadGames, pushGame, removeGame, LIMIT, type SavedGame } from '../lib/saved';
import { REWARD, earnCoins, useAccount } from '../lib/account';
import { touchStreak } from '../lib/streak';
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
  pieceCount,
  positionKey,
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

const NOTE_WORD: Record<string, string> = {
  '!!': 'Eng kuchli yurish',
  '★': 'Ajoyib yurish',
  '✓': 'Yaxshi yurish',
  '?!': 'Nomaqbul yurish',
  '?': 'Xato',
  '??': 'Qo‘pol xato',
};

type AsideTab = 'moves' | 'settings' | 'analysis' | 'rules';

const ICONS = {
  new: 'M12 5v14M5 12h14',
  undo: 'M9 14L4 9l5-5M4 9h9a6 6 0 0 1 0 12h-3',
  hint: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.5.4.8 1 .8 1.7V16h5.6v-.5c0-.7.3-1.3.8-1.7A6 6 0 0 0 12 3z',
  flip: 'M4 9a8 8 0 0 1 13.7-3.7M20 5v4h-4M20 15a8 8 0 0 1-13.7 3.7M4 19v-4h4',
  coach: 'M12 3l1.9 4.6L18.5 9.5 13.9 11.4 12 16l-1.9-4.6L5.5 9.5l4.6-1.9zM18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z',
  gear: 'M12 15.5A3.5 3.5 0 1 0 12 8.5a3.5 3.5 0 0 0 0 7zM19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2 2 2 0 1 1-4 0 1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15a2 2 0 1 1 0-4 1.7 1.7 0 0 0 1.4-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 10 3a2 2 0 1 1 4 0 1.7 1.7 0 0 0 2.9 1.4l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 11a2 2 0 1 1 0 4z',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  book: 'M4 5a2 2 0 0 1 2-2h12v18H6a2 2 0 0 0-2 2z',
};

export function Play({
  engine,
  onLive,
  externalArrow = null,
  onCoach,
  onPremium,
}: {
  engine: Engine;
  onLive?: (state: { fen: string; moves: string[]; side: 'white' | 'black' }) => void;
  externalArrow?: { from: number; to: number } | null;
  onCoach?: () => void;
  onPremium?: () => void;
}) {
  const account = useAccount();
  /** AI Ustoz chati va xato tahlili faqat PREMIUM'da ochiq. */
  const premium = account.pro;
  const [level, setLevel] = useState(3);
  const [lockNote, setLockNote] = useState<string | null>(null);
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
  const [flipped, setFlipped] = useState(false);
  const [aside, setAside] = useState<AsideTab>('moves');
  const [sheet, setSheet] = useState(false);
  const quiet = useRef(0);
  const noCapture = useRef(0);
  const savedRef = useRef(false);
  const posKeys = useRef<string[]>([]);
  const movesRef = useRef<HTMLDivElement | null>(null);

  const pos = useMemo(() => parseFen(fen), [fen]);
  const review = games.find((g) => g.id === reviewId) ?? null;
  const myColor = side === 'white' ? WHITE : BLACK;
  const arrow = hintArrow ?? tip?.arrow ?? externalArrow ?? null;
  const levelForSave = twoPlayer ? 0 : level;
  const beginFen = twoPlayer && side === 'black' ? BLACK_START_FEN : START_FEN;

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
    noCapture.current = move.caps.length ? 0 : noCapture.current + 1;
    const next = applyMove(base, move);
    posKeys.current = [...posKeys.current, positionKey(next)].slice(-100);
    setFen(toFen(next));
    setLastMove(move);
    setHistory((h) => [...h, { uci: moveNotation(move), note, fen: toFen(next), mv: move }]);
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
    // Urish majburiy bo‘lsa, bot o‘ylab turmaydi — zarbni darhol oladi.
    const legal = legalMoves(current);
    const forcedCapture = legal.length > 0 && legal.every((m) => m.caps.length > 0);
    const timeMs = forcedCapture ? Math.min(cfg.timeMs, 120) : cfg.timeMs;
    engine
      .analyze(fen, cfg.depth, timeMs, forcedCapture ? 0 : cfg.weak)
      .then(async (res) => {
        const wait = forcedCapture
          ? 0
          : Math.max(0, (cfg.minMs ?? 600) - (performance.now() - started));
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
    const pos = parseFen(fen);
    const key = positionKey(pos);
    const repeats = posKeys.current.filter((k) => k === key).length;
    const total = pieceCount(pos, WHITE).total + pieceCount(pos, BLACK).total;
    const st = gameStatus(pos, quiet.current);
    if (st.over) {
      const who = st.result === 'draw' ? 'Durang' : st.result === 'white' ? 'Oq yutdi' : 'Qora yutdi';
      setResult(`${who} — ${st.reason}`);
    } else if (repeats >= 3) {
      setResult('Durang — Pozitsiya 3 marta takrorlandi');
    } else if (total <= 3 && noCapture.current >= 10) {
      setResult('Durang — Endshpil qoidasi bo‘yicha durrang');
    } else if (quiet.current >= 30) {
      setResult('Durang — 15 yurish qoidasi bo‘yicha durrang');
    }
  }, [fen]);

  // save the finished game once and pay out the coins for it
  useEffect(() => {
    if (!result) return;
    saveGame(result, history, levelForSave);
    if (!twoPlayer) {
      const draw = result.startsWith('Durang');
      const whiteWon = result.startsWith('Oq yutdi');
      const won = !draw && (whiteWon ? side === 'white' : side === 'black');
      earnCoins(draw ? REWARD.draw : won ? REWARD.win : REWARD.loss);
    }
    // Kunlik streak: bugungi o'yin hisoblanadi.
    touchStreak();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  const onPlayerMove = (move: Move) => {
    if (thinking || result || review) return;
    if (!twoPlayer && parseFen(fen).turn !== myColor) return;
    // Yangi yurish: eski ustoz izohi yopiladi, yangisi tahlildan keyin chiqadi.
    setTip(null);
    const baseFen = fen;
    const base = parseFen(baseFen);
    const played = moveNotation(move);
    commit(base, move, '');
    const afterFen = toFen(applyMove(base, move));
    // deeper than the bot's own search: shallow scores make every move look equal
    const depth = 11;
    const ms = twoPlayer ? 900 : 1200;
    Promise.all([engine.analyze(baseFen, depth, ms), engine.analyze(afterFen, depth, ms)])
      .then(([pre, post]) => {
        const loss = lossBetween(pre.score, post.score);
        const onlyMove = legalMoves(base).length <= 1;
        const isBest = pre.move === played;
        const note = judgeNote(loss, isBest, onlyMove);
        const turnAfter = parseFen(afterFen).turn;
        setEvalScore(turnAfter === WHITE ? post.score : -post.score);
        setEvalDepth(post.depth);
        // Bepul rejim: baho ko'rinadi, ustoz izohi va belgilari yopiq.
        if (!premium) return;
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
    noCapture.current = 0;
    const startFen = hotseat && nextSide === 'black' ? BLACK_START_FEN : START_FEN;
    posKeys.current = [positionKey(parseFen(startFen))];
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
    noCapture.current = 0;
    posKeys.current = [positionKey(parseFen(target))];
    setHistory(keep);
    setFen(target);
    setLastMove(keep.length ? keep[keep.length - 1].mv : null);
    setResult(null);
    setTip(null);
    setHintArrow(null);
    setEvalDepth(0);
    // refresh the eval bar for the position we jumped to
    engine
      .analyze(target, 8, 800)
      .then((res) => {
        const turn = parseFen(target).turn;
        setEvalScore(turn === WHITE ? res.score : -res.score);
        setEvalDepth(res.depth);
      })
      .catch(() => undefined);
  };

  const hint = async () => {
    const res = await engine.analyze(fen, 14, 3000);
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

  const openAside = (next: AsideTab) => {
    setAside(next);
    setSheet(true);
  };

  if (review) {
    return <GameReview game={review} engine={engine} onClose={() => setReviewId(null)} />;
  }

  // Eng oxirgi izohli yurish: bot javob bergach ham belgi ko'rinib turadi.
  const lastNote = history.length ? ([...history].reverse().find((h) => h.note) ?? null) : null;

  // Yangi yurish qo'shilganda ro'yxat oxiriga (eng so'nggi yurishga) suriladi.
  useEffect(() => {
    const box = movesRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [history.length]);
  const turnMine = twoPlayer || pos.turn === myColor;

  return (
    <div className="play3">
      {/* ---------------------------------------------------------- board */}
      <section className="board-col">
        <div className="playerline">
          <div className={`avatar ${twoPlayer ? '' : 'bot'}`}>{twoPlayer ? (flipped ? '●' : '○') : 'AI'}</div>
          <div className="pl-main">
            <div className="pl-name">
              {twoPlayer ? (flipped ? 'Oq o‘yinchi' : 'Qora o‘yinchi') : levelInfo.name}
            </div>
            <div className="tiny muted">
              {twoPlayer ? (turnMine ? 'Yurish navbati sizda' : 'Kutmoqda') : thinking ? 'Chuqur o‘ylayapti…' : evalDepth ? `Chuqurlik ${evalDepth}` : 'Kuchli dvigatel'}
            </div>
          </div>
          <div className={`eval-chip ${shownEval >= 0 ? 'pos' : 'neg'}`}>{scoreText}</div>
        </div>

        {(() => {
          const total = pieceCount(pos, WHITE).total + pieceCount(pos, BLACK).total;
          const remaining15 = 30 - quiet.current;
          const remainingEnd = total <= 3 ? 10 - noCapture.current : Infinity;
          const remaining = Math.min(remaining15, remainingEnd);
          if (remaining > 0 && remaining <= 5) {
            return <div className="badge-warn" style={{ marginBottom: 8 }}>⏳ Durranggacha: {remaining} yurish qoldi</div>;
          }
          return null;
        })()}
        <div className="board-stage">
          <div className="evalbar" title={`Baholash shkalasi (${side === 'white' ? 'oq' : 'qora'} tomondan)`}>
            <div className="white-part" style={barStyle} />
            <span className="eval-num">{scoreText}</span>
          </div>
          <Board
            fen={fen}
            onMove={onPlayerMove}
            lastMove={lastMove}
            arrow={arrow}
            flipped={flipped}
            interactive={!thinking && !result && (twoPlayer || pos.turn === myColor)}
          />
        </div>

        <div className="playerline">
          <div className="avatar">{twoPlayer ? (flipped ? '○' : '●') : 'S'}</div>
          <div className="pl-main">
            <div className="pl-name">
              {twoPlayer ? (flipped ? 'Qora o‘yinchi' : 'Oq o‘yinchi') : 'Siz'}
            </div>
            <div className="tiny muted">
              {twoPlayer
                ? turnMine
                  ? 'Yurish navbati sizda'
                  : 'Kutmoqda'
                : side === 'white'
                  ? 'Oq toshlar'
                  : 'Qora toshlar'}
            </div>
          </div>
          {capturesForced && !result ? <span className="badge-warn">Majburiy urish</span> : null}
          {thinking ? <span className="badge-live">o‘ylayapti</span> : null}
        </div>

        <div className="actionbar">
          <button className="act act-primary" onClick={reset} title="Yangi o‘yin">
            <svg viewBox="0 0 24 24"><path d={ICONS.new} /></svg>
            <span>Yangi</span>
          </button>
          <button className="act" onClick={undo} disabled={!history.length || thinking} title="Orqaga">
            <svg viewBox="0 0 24 24"><path d={ICONS.undo} /></svg>
            <span>Orqaga</span>
          </button>
          <button className="act" onClick={() => void hint()} disabled={thinking || !!result} title="Maslahat">
            <svg viewBox="0 0 24 24"><path d={ICONS.hint} /></svg>
            <span>Maslahat</span>
          </button>
          <button className="act" onClick={() => setFlipped((v) => !v)} title="Doskani aylantirish">
            <svg viewBox="0 0 24 24"><path d={ICONS.flip} /></svg>
            <span>Aylantirish</span>
          </button>
          <button
            className={`act act-coach ${premium ? '' : 'act-locked'}`}
            onClick={() => (premium ? onCoach?.() : onPremium?.())}
            title={premium ? 'Ustoz AI bilan suhbat' : 'AI Ustoz — PREMIUM tarifida'}
          >
            <svg viewBox="0 0 24 24"><path d={ICONS.coach} /></svg>
            <span>AI Ustoz</span>
            {!premium ? <span className="act-lock" aria-hidden="true">🔒</span> : null}
          </button>
        </div>

        {comboLength >= 3 && !result ? (
          <div className="combo">
            Kombinatsiya imkoniyati bor — ketma-ket {comboLength} tosh urish mumkin.
          </div>
        ) : null}

        <div className="mobile-tabs">
          <button onClick={() => openAside('settings')}>
            <svg viewBox="0 0 24 24"><path d={ICONS.gear} /></svg> Sozlamalar
          </button>
          <button onClick={() => openAside('analysis')}>
            <svg viewBox="0 0 24 24"><path d={ICONS.chart} /></svg> Tahlil
          </button>
          <button onClick={() => openAside('rules')}>
            <svg viewBox="0 0 24 24"><path d={ICONS.book} /></svg> Qoidalar
          </button>
        </div>
      </section>


      {/* ---------------------------------------------------------- aside */}
      {sheet ? <div className="sheet-backdrop" onClick={() => setSheet(false)} /> : null}
      <aside className={`play-aside ${sheet ? 'open' : ''}`}>
        <div className="seg seg-4 aside-seg">
          <button className={aside === 'moves' ? 'active' : ''} onClick={() => setAside('moves')}>
            Yurishlar
          </button>
          <button className={aside === 'settings' ? 'active' : ''} onClick={() => setAside('settings')}>
            Sozlamalar
          </button>
          <button className={aside === 'analysis' ? 'active' : ''} onClick={() => setAside('analysis')}>
            Tahlil
          </button>
          <button className={aside === 'rules' ? 'active' : ''} onClick={() => setAside('rules')}>
            Qoidalar
          </button>
        </div>

        <div className="scroll-area aside-body">
          {aside === 'moves' ? (
            <>
              <div className="card panel-card">
                <div className="panel-head">
                  <h3>Yurishlar</h3>
                  <span className="tiny muted">{history.length} ply</span>
                </div>
                {pairs.length === 0 ? (
                  <p className="small muted pad">Oq toshni bosing — o‘yin boshlanadi.</p>
                ) : (
                  <div className="moves scroll-area" ref={movesRef}>
                    {pairs.map((p) => (
                      <MoveRow
                        key={`aside-${p.n}`}
                        pair={p}
                        lastIndex={history.length - 1}
                        onJump={(idx) => gotoPly(idx + 1)}
                      />
                    ))}
                  </div>
                )}
              </div>
              <div className="card panel-card note-panel">
                <div className="panel-head">
                  <h3>Ustoz izohi</h3>
                  <span className={`dot ${coach ? 'on' : ''}`} />
                </div>
                <div className="scroll-area note-body">
                  {result ? <div className="result">{result}</div> : null}
                  {!premium ? (
                    <div className="tip soft">
                      <b>🔒 Ustoz izohi — PREMIUM tarifida</b>
                      <div className="small" style={{ marginTop: 6 }}>
                        Bepul rejimda Ustoz xatoni ko‘rsatmaydi va AI Ustoz chati yopiq.
                      </div>
                      <button className="btn btn-primary btn-mini" style={{ marginTop: 8 }} onClick={() => onPremium?.()}>
                        💎 PREMIUM sotib olish
                      </button>
                    </div>
                  ) : (
                    <>
                      {tip ? <div className="tip">{tip.text}</div> : null}
                      {!tip && !result && lastNote?.note ? (
                        <div className="tip soft">
                          <b className={NOTE_CLASS[lastNote.note] ?? ''}>{NOTE_WORD[lastNote.note] ?? lastNote.note}</b> —{' '}
                          {lastNote.uci}
                        </div>
                      ) : null}
                      {!tip && !result && !lastNote ? (
                        <p className="small muted pad">
                          Har yurishdan keyin Ustoz xatoni, eng kuchli davomni va kombinatsiyani shu yerda tushuntiradi.
                        </p>
                      ) : null}
                    </>
                  )}
                </div>
              </div>
            </>
          ) : null}
          {aside === 'settings' ? (
            <>
              <div className="field">
                <label className="field-label">Rejim</label>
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
              </div>

              {!twoPlayer ? (
                <div className="field">
                  <label className="field-label">Daraja</label>
                  <div className="levels">
                    {LEVELS.map((l) => {
                      const locked = l.id >= 4 && !account.pro;
                      return (
                        <button
                          key={l.id}
                          className={l.id === level ? 'active' : ''}
                          onClick={() => {
                            if (locked) {
                              setLockNote('Usta va Grossmeyster darajalari PREMIUM tarifida ochiladi.');
                              return;
                            }
                            setLockNote(null);
                            setLevel(l.id);
                          }}
                          title={locked ? 'PREMIUM kerak' : undefined}
                        >
                          <b>{locked ? '🔒' : l.id}</b>
                          {l.name}
                        </button>
                      );
                    })}
                  </div>
                  <div className="tiny muted" style={{ marginTop: 6 }}>
                    {levelInfo.name}
                  </div>
                  {lockNote ? (
                    <div className="card" style={{ marginTop: 10, padding: 12 }}>
                      <div className="small" style={{ marginBottom: 8 }}>{lockNote}</div>
                      <button className="btn btn-primary btn-mini" onClick={() => onPremium?.()}>
                        💎 PREMIUM sotib olish
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div className="field">
                <label className="field-label">Rang</label>
                <div className="side-pick">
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
              </div>

              <label className={`switch ${premium ? '' : 'is-locked'}`}>
                <input
                  type="checkbox"
                  checked={premium && coach}
                  disabled={!premium}
                  onChange={(e) => setCoach(e.target.checked)}
                />
                <span>
                  {premium ? 'Ustoz rejimi — xatoni ko‘rsatadi' : '🔒 Ustoz rejimi — xatoni ko‘rsatadi (PREMIUM)'}
                </span>
              </label>
              {!premium ? (
                <button className="btn btn-primary btn-mini" onClick={() => onPremium?.()}>
                  💎 PREMIUM sotib olish
                </button>
              ) : null}
            </>
          ) : null}

          {aside === 'analysis' ? (
            <>
              <div className="kv">
                <div>
                  <b>{scoreText}</b>
                  <span>baho</span>
                </div>
                <div>
                  <b>{evalDepth || '—'}</b>
                  <span>chuqurlik</span>
                </div>
                <div>
                  <b>{history.length}</b>
                  <span>yurish</span>
                </div>
              </div>
              <div className="row" style={{ marginTop: 12 }}>
                <button className="btn btn-primary" onClick={analyseCurrent} disabled={history.length < 2 || thinking}>
                  Partiyani tahlil qilish
                </button>
              </div>

              <div className="panel-head" style={{ marginTop: 18 }}>
                <h3>Yurishlar</h3>
                <span className="tiny muted">{history.length} ply</span>
              </div>
              {pairs.length === 0 ? (
                <p className="small muted pad">Hali yurish yo‘q.</p>
              ) : (
                <div className="moves scroll-area" style={{ maxHeight: 210 }}>
                  {pairs.map((p) => (
                    <MoveRow
                      key={`sheet-${p.n}`}
                      pair={p}
                      lastIndex={history.length - 1}
                      onJump={(idx) => gotoPly(idx + 1)}
                    />
                  ))}
                </div>
              )}
              <div className="panel-head" style={{ marginTop: 18 }}>
                <h3>Saqlangan partiyalar</h3>
                <span className="tiny muted">
                  {games.length}/{LIMIT}
                </span>
              </div>
              {games.length === 0 ? (
                <p className="small muted pad">Tugagan partiya avtomatik saqlanadi.</p>
              ) : (
                <div className="games scroll-area" style={{ maxHeight: 260 }}>
                  {games.map((g) => (
                    <div key={g.id} className="game-item">
                      <div className="gi-main">
                        <b>
                          {g.level === 0 ? '2 kishilik' : `Daraja ${g.level}`} · {g.moves.length} yurish
                        </b>
                        <span className="tiny muted">{new Date(g.date).toLocaleDateString()}</span>
                      </div>
                      <button className="btn btn-mini" onClick={() => setReviewId(g.id)}>
                        Tahlil
                      </button>
                      <button className="btn btn-mini" title="O‘chirish" onClick={() => setGames(removeGame(g.id))}>
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}

          {aside === 'rules' ? (
            <ul className="rules">
              <li>Urish majburiy, lekin qaysi zarbni tanlash erkin.</li>
              <li>Oddiy tosh faqat oldinga yuradi, orqaga ham uradi.</li>
              <li>Damka uzoqqa yuradi va uzoqdan uradi.</li>
              <li>Damka bo‘lish jarayonida zarb davom etadi.</li>
              <li>Pobitye (o‘lgan) toshlar yurish oxirigacha doskada turadi.</li>
            </ul>
          ) : null}
        </div>

        <button className="sheet-close btn btn-mini" onClick={() => setSheet(false)}>
          Yopish
        </button>
      </aside>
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
