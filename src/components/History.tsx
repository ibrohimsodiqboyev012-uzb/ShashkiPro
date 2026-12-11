import { useCallback, useEffect, useState } from 'react';
import { Panel } from './Panel';
import { GameReview } from './GameReview';
import { START_FEN, applyMove, legalMoves, moveNotation, parseFen, toFen } from '../engine/rules';
import { HISTORY_REASON, fetchHistory, fetchHistoryGame, type PvpHistoryGame, type PvpHistoryItem } from '../lib/pvp';
import type { SavedGame } from '../lib/saved';
import type { useEngine } from '../lib/useEngine';

type Engine = ReturnType<typeof useEngine>;

interface Props {
  engine: Engine;
  onClose: () => void;
  /** Tarix to'g'ridan-to'g'ri shu o'yin bilan ochiladi (PVP natijasidan). */
  initialId?: string | null;
}

const RESULT_LABEL: Record<PvpHistoryItem['result'], string> = {
  win: 'G‘alaba',
  loss: 'Mag‘lubiyat',
  draw: 'Durrang',
};

/** Saqlangan yurishlardan tahlil uchun pozitsiyalar zanjirini quradi. */
function replay(item: PvpHistoryGame): SavedGame | null {
  let pos = parseFen(START_FEN);
  const fens = [toFen(pos)];
  const moves: string[] = [];

  for (const stored of item.moves) {
    const legal = legalMoves(pos);
    const same = legal.filter((m) => m.from === stored.from && m.to === stored.to);
    const caps = stored.captured?.length ?? 0;
    const chosen = same.find((m) => m.caps.length === caps) ?? same[0] ?? null;
    if (!chosen) return null;
    pos = applyMove(pos, chosen);
    moves.push(moveNotation(chosen));
    fens.push(toFen(pos));
  }

  if (!moves.length) return null;
  const played = new Date(item.playedAt).getTime();
  return {
    id: item.id,
    date: Number.isFinite(played) ? played : Date.now(),
    level: 0,
    moves,
    fens,
    result: `${RESULT_LABEL[item.result]} · ${HISTORY_REASON[item.reason] ?? item.reason}`,
  };
}

/** PVP o'yinlari tarixi: ro'yxat va har bir yurish bo'yicha tahlil. */
export function History({ engine, onClose, initialId }: Props) {
  const [items, setItems] = useState<PvpHistoryItem[] | null>(null);
  const [game, setGame] = useState<{ meta: PvpHistoryGame; saved: SavedGame } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const open = useCallback(async (id: string) => {
    setBusyId(id);
    setNote(null);
    const data = await fetchHistoryGame(id);
    setBusyId(null);
    if (!data) {
      setNote('O‘yin yuklanmadi. Internetni tekshiring.');
      return;
    }
    const saved = replay(data);
    if (!saved) {
      setNote('Bu o‘yinning yurishlari to‘liq saqlanmagan.');
      return;
    }
    setGame({ meta: data, saved });
  }, []);

  useEffect(() => {
    let cancelled = false;
    void fetchHistory().then((list) => {
      if (!cancelled) setItems(list);
    });
    if (initialId) void open(initialId);
    return () => {
      cancelled = true;
    };
  }, [initialId, open]);

  if (game) {
    return (
      <Panel title={`TAHLIL · ${game.meta.id}`} onClose={onClose} wide>
        <button className="btn btn-mini" onClick={() => setGame(null)} style={{ marginBottom: 10 }}>
          ← Tarixga qaytish
        </button>
        <GameReview game={game.saved} engine={engine} onClose={() => setGame(null)} />
      </Panel>
    );
  }

  return (
    <Panel title="O‘YINLAR TARIXI" onClose={onClose} wide>
      <p className="small muted" style={{ marginTop: 0 }}>
        Onlayn (PVP) o‘yinlaringiz shu yerda. O‘yinni bosing — barcha yurishlarni oldinga va orqaga ko‘chirib,
        dvigatel bahosini ko‘rasiz.
      </p>

      {note ? <div className="feedback bad">{note}</div> : null}

      {items === null ? (
        <p className="muted">Tarix yuklanmoqda…</p>
      ) : items.length === 0 ? (
        <p className="small muted">
          Hozircha onlayn o‘yin yo‘q. PVP bo‘limida o‘yin o‘ynang — u avtomatik shu ro‘yxatga tushadi.
        </p>
      ) : (
        <div className="hist-list">
          {items.map((item) => (
            <button
              key={item.id}
              className="hist-row"
              onClick={() => void open(item.id)}
              disabled={busyId !== null}
            >
              <span className={`hist-res ${item.result}`}>{RESULT_LABEL[item.result]}</span>
              <span className="hist-main">
                <b>{item.you === 'white' ? item.black : item.white}</b>
                <span className="tiny muted">
                  {item.id} · {item.timeControl} · {HISTORY_REASON[item.reason] ?? item.reason}
                </span>
              </span>
              <span className="tiny muted">{busyId === item.id ? 'Yuklanmoqda…' : new Date(item.playedAt).toLocaleString()}</span>
            </button>
          ))}
        </div>
      )}
    </Panel>
  );
}
