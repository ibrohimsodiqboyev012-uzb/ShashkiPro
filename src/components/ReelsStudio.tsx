import { useMemo, useState } from 'react';
import { Panel } from './Panel';
import { Board } from './Board';
import {
  type Color,
  type Move,
  BLACK,
  START_FEN,
  WHITE,
  applyMove,
  moveNotation,
  parseFen,
  sqName,
  toFen,
} from '../engine/rules';

interface Step {
  fenBefore: string;
  fenAfter: string;
  move: Move;
  notation: string;
}

/** Clipboard'ga nusxalash. Eski brauzerlar uchun zaxira usul. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(area);
      return ok;
    } catch {
      return false;
    }
  }
}

function safeFileName(name: string): string {
  const base = name.trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').slice(0, 60);
  return `${base || 'partiya'}.json`;
}

/**
 * Admin uchun Gold Reels studiyasi: taxtada partiya tuzadi, yurishlarni
 * belgilaydi va tayyor JSON'ni nusxalaydi yoki fayl qilib yuklab oladi.
 */
export function ReelsStudio({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('MATEMATIKA — PRO');
  const [fen, setFen] = useState(START_FEN);
  const [steps, setSteps] = useState<Step[]>([]);
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [comboStartMove, setComboStartMove] = useState<number | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const pos = useMemo(() => parseFen(fen), [fen]);
  const turn: Color = pos.turn;

  const json = useMemo(
    () =>
      JSON.stringify(
        {
          name: name.trim() || 'Partiya nomi',
          moves: steps.map((s) => ({
            from: sqName(s.move.from),
            to: sqName(s.move.to),
            captured: s.move.caps.map(sqName),
            notation: s.notation,
          })),
          comboStartMove: comboStartMove ?? 0,
        },
        null,
        2,
      ),
    [name, steps, comboStartMove],
  );

  const onMove = (move: Move) => {
    const before = fen;
    const after = toFen(applyMove(parseFen(before), move));
    setSteps((list) => [
      ...list,
      { fenBefore: before, fenAfter: after, move, notation: moveNotation(move) },
    ]);
    setFen(after);
    setLastMove(move);
    setNote(null);
  };

  const undo = () => {
    if (!steps.length) return;
    const last = steps[steps.length - 1];
    const next = steps.slice(0, -1);
    setSteps(next);
    setFen(last.fenBefore);
    setLastMove(next.length ? next[next.length - 1].move : null);
    setComboStartMove((value) => (value && value > next.length ? null : value));
    setNote(null);
  };

  const reset = () => {
    setFen(START_FEN);
    setSteps([]);
    setLastMove(null);
    setComboStartMove(null);
    setNote(null);
  };

  const toggleTurn = () => {
    setFen(toFen({ board: new Uint8Array(pos.board), turn: turn === WHITE ? BLACK : WHITE }));
    setNote(null);
  };

  const markCombo = (index: number) => {
    const moveNumber = index + 1;
    setComboStartMove((value) => (value === moveNumber ? null : moveNumber));
    setNote(null);
  };

  const copyJson = async () => {
    const ok = await copyText(json);
    setNote(
      ok
        ? { ok: true, text: 'JSON nusxalandi!' }
        : { ok: false, text: 'Nusxalash ishlamadi. Brauzer ruxsatini tekshiring.' },
    );
  };

  const downloadJson = () => {
    try {
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = safeFileName(name);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNote({ ok: true, text: 'JSON yuklab olindi!' });
    } catch {
      setNote({ ok: false, text: 'Faylni yuklab bo‘lmadi.' });
    }
  };

  return (
    <Panel title="GOLD REELS YASASH" onClose={onClose} wide>
      <div className="reels-studio">
        <div className="reels-top">
          <label className="admin-field" style={{ flex: '1 1 240px' }}>
            <span className="tiny muted">Partiya nomi</span>
            <input
              className="acct-input"
              value={name}
              maxLength={80}
              placeholder="MATEMATIKA — PRO"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <span className="chip">Yurishlar: {steps.length}</span>
          <span className={`chip ${comboStartMove ? 'active' : ''}`}>
            Combo: {comboStartMove ? `${comboStartMove}-yurish` : 'belgilanmagan'}
          </span>
        </div>

        <div className="reels-layout">
          <div className="reels-board">
            <div className="row" style={{ marginBottom: 8 }}>
              <button className="btn btn-mini" onClick={undo} disabled={!steps.length}>
                ↩️ Orqaga qaytarish
              </button>
              <button className="btn btn-mini danger" onClick={reset} disabled={!steps.length && fen === START_FEN}>
                ♻️ Tozalash
              </button>
              <button className="btn btn-mini" onClick={toggleTurn}>
                Navbat: {turn === WHITE ? 'Oq' : 'Qora'}
              </button>
              <button className="btn btn-mini" onClick={() => setFlipped((v) => !v)} title="Doskani aylantirish">
                🔄 Aylantirish{flipped ? ' (qora pastda)' : ''}
              </button>
            </div>
            <Board fen={fen} onMove={onMove} lastMove={lastMove} flipped={flipped} />
            <p className="tiny muted" style={{ margin: '8px 0 0' }}>
              Oq yoki qora toshni bosing. Urish majburiy. Ketma-ket urishda har bir katakni navbat bilan
              bosing. Damkaga chiqish avtomatik ishlaydi.
            </p>
          </div>

          <div className="reels-side">
            <div className="spread">
              <h4 style={{ margin: 0 }}>Yurishlar</h4>
              <span className="tiny muted">{steps.length} ta</span>
            </div>
            {steps.length === 0 ? (
              <span className="tiny muted">Hali yurish yo‘q. Taxtada birinchi yurishni qiling.</span>
            ) : (
              <div className="reels-moves">
                {steps.map((step, index) => {
                  const moveNumber = index + 1;
                  const active = comboStartMove === moveNumber;
                  return (
                    <div className={`reel-move ${active ? 'is-combo' : ''}`} key={`${index}-${step.notation}`}>
                      <span className="num">{moveNumber}.</span>
                      <span className="not">{step.notation}</span>
                      <button className={`btn btn-mini ${active ? 'btn-primary' : ''}`} onClick={() => markCombo(index)}>
                        🔥 Combo (Drop)
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="reels-export">
              <button className="btn btn-primary" onClick={() => void copyJson()}>
                📋 JSON Nusxalash
              </button>
              <button className="btn" onClick={downloadJson}>
                ⬇️ JSON Yuklab olish
              </button>
            </div>
            {note ? <span className={`acct-msg ${note.ok ? 'ok' : 'bad'}`}>{note.text}</span> : null}

            <details>
              <summary className="tiny muted" style={{ cursor: 'pointer' }}>
                JSON ko‘rinishi
              </summary>
              <pre className="reels-json">{json}</pre>
            </details>
          </div>
        </div>
      </div>
    </Panel>
  );
}
