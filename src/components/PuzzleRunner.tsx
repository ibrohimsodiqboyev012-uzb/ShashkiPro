import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Board } from './Board';
import { type Move, BLACK, applyMove, moveNotation, parseFen, parseMove, toFen } from '../engine/rules';
import { PRICE, charge } from '../lib/account';

interface Props {
  fen: string;
  line: string[];
  onSolved?: () => void;
  header?: ReactNode;
  footer?: ReactNode;
  solvedLabel?: string;
  allowHint?: boolean;
}

export function PuzzleRunner({ fen, line, onSolved, header, footer, solvedLabel, allowHint = true }: Props) {
  const [cur, setCur] = useState(fen);
  const [step, setStep] = useState(0);
  const [state, setState] = useState<'idle' | 'wrong' | 'solved'>('idle');
  const [tries, setTries] = useState(0);
  const [hint, setHint] = useState<string | null>(null);
  const [hintNote, setHintNote] = useState<string | null>(null);
  // Masala qora yurishi bilan boshlansa, doska avtomatik aylanadi.
  const [flipped, setFlipped] = useState(() => parseFen(fen).turn === BLACK);
  const solvedRef = useRef(false);

  useEffect(() => {
    setCur(fen);
    setStep(0);
    setState('idle');
    setTries(0);
    setHint(null);
    setHintNote(null);
    setFlipped(parseFen(fen).turn === BLACK);
    solvedRef.current = false;
  }, [fen]);

  useEffect(() => {
    if (state === 'solved' && !solvedRef.current) {
      solvedRef.current = true;
      onSolved?.();
    }
  }, [state, onSolved]);

  const onMove = (move: Move) => {
    if (state === 'solved') return;
    const uci = moveNotation(move);
    if (uci !== line[step]) {
      setState('wrong');
      setTries((t) => t + 1);
      return;
    }
    const pos = parseFen(cur);
    let next = applyMove(pos, move);
    let s = step + 1;
    const reply = line[s];
    if (reply) {
      const replyMove = parseMove(next, reply);
      if (replyMove) {
        next = applyMove(next, replyMove);
        s++;
      }
    }
    setCur(toFen(next));
    setStep(s);
    setHint(null);
    if (s >= line.length) setState('solved');
    else setState('idle');
  };

  const showHint = () => {
    if (!charge(PRICE.solution)) {
      setHintNote(
        `Yechim ${PRICE.solution} tanga turadi, hisobingizda yetarli tanga yo‘q. ` +
          'Masalani o‘zingiz yeching yoki Pro obuna oling.',
      );
      return;
    }
    setHintNote(null);
    setHint(line[step] ?? null);
  };

  const turn = parseFen(cur).turn;

  return (
    <div className="board-col">
      {header}
      <Board
        fen={cur}
        onMove={onMove}
        interactive={state !== 'solved'}
        dim={state === 'solved'}
        flipped={flipped}
      />
      <div className="row">
        <span className="chip">{turn === 1 ? 'Oq yurishi' : 'Qora yurishi'}</span>
        {line.length > 1 ? <span className="chip">Yechim: {Math.ceil(line.length / 2)} yurish</span> : null}
        {allowHint ? (
          <button className="btn" onClick={showHint} disabled={state === 'solved'} title={`${PRICE.solution} tanga`}>
            Yechimni ko‘rsatish
          </button>
        ) : null}
      </div>
      {hint ? (
        <div className="tip">
          To‘g‘ri davom: <b>{hint}</b>
        </div>
      ) : null}
      {hintNote ? <div className="feedback bad">{hintNote}</div> : null}
      {state === 'solved' ? (
        <div className="feedback good">✓ {solvedLabel ?? 'To‘g‘ri! Masala yechildi.'}</div>
      ) : null}
      {state === 'wrong' ? (
        <div className="feedback bad">
          ✗ Bu yurish yechim emas. {tries >= 2 ? `Maslahat: ${line[step]}` : 'Yana urinib ko‘ring.'}
        </div>
      ) : null}
      {footer}
    </div>
  );
}
