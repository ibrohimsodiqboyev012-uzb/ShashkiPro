import { useCallback, useEffect, useMemo, useState } from 'react';
import { Panel } from './Panel';
import { Board } from './Board';
import { fetchHistoryGame, HISTORY_REASON, type PvpHistoryGame } from '../lib/pvp';
import { buildReels, findHighlights, replayHistory } from '../lib/quickAnalysis';

interface Props {
  /** PVP xona kodi (tugagan o'yin). */
  roomId: string;
  onClose: () => void;
  /** To'liq tahlil (yurishlar bahosi) — tarix paneli. */
  onFull?: (id: string) => void;
}

/** Clipboard'ga nusxalash (eski brauzerlar uchun zaxira usul bilan). */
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

function downloadJson(name: string, json: string) {
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 60) || 'partiya'}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const RESULT_LABEL: Record<string, string> = { win: 'G‘alaba', loss: 'Mag‘lubiyat', draw: 'Durrang' };

/**
 * O'yindan keyingi tezkor tahlil: eng ko'p dona urilgan yurish va eng katta
 * yo'qotish. Shu oynada «Reels JSON» ham olinadi.
 */
export function QuickReview({ roomId, onClose, onFull }: Props) {
  const [game, setGame] = useState<PvpHistoryGame | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [ply, setPly] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    const data = await fetchHistoryGame(roomId);
    setBusy(false);
    if (!data) {
      setNote('Partiya topilmadi yoki yurishlari to‘liq saqlanmagan.');
      return;
    }
    setGame(data);
    setNote(null);
  }, [roomId]);

  useEffect(() => {
    void load();
  }, [load]);

  const data = useMemo(() => {
    if (!game) return null;
    const replayed = replayHistory(game.moves);
    if (!replayed) return null;
    return { ...replayed, ...findHighlights(replayed.steps), game };
  }, [game]);

  const reelsJson = useMemo(
    () =>
      data
        ? buildReels({
            name: `${data.game.white} — ${data.game.black}`,
            result: RESULT_LABEL[data.game.result] ?? data.game.result,
            steps: data.steps,
            comboMove: data.best?.ply ?? 0,
          })
        : '',
    [data],
  );

  const index = ply ?? (data ? data.fens.length - 1 : 0);
  const lastMove = data && index > 0 ? data.steps[index - 1].move : null;

  const copyReels = async () => {
    const ok = await copyText(reelsJson);
    setCopied(ok);
    window.setTimeout(() => setCopied(false), 1600);
    if (!ok) downloadJson(`${game?.white ?? 'partiya'}-${roomId}`, reelsJson);
  };

  return (
    <Panel title={`PARTIYA TAHLILI · ${roomId}`} onClose={onClose} wide>
      {busy || (!data && !note) ? (
        <div className="card">
          <div className="loader" aria-hidden="true" />
          <p className="muted">Partiya yuklanmoqda…</p>
        </div>
      ) : null}

      {note ? (
        <div className="card">
          <p className="small" style={{ marginTop: 0 }}>
            {note}
          </p>
          <div className="row">
            <button className="btn" onClick={() => void load()}>
              Qayta urinish
            </button>
            <button className="btn btn-primary" onClick={onClose}>
              Yopish
            </button>
          </div>
        </div>
      ) : null}

      {data ? (
        <>
          <div className="card qr-head">
            <b>
              {data.game.white} — {data.game.black}
            </b>
            <span className="tiny muted">
              {RESULT_LABEL[data.game.result] ?? data.game.result} ·{' '}
              {HISTORY_REASON[data.game.reason] ?? data.game.reason} · {data.steps.length} yurish ·{' '}
              {data.game.timeControl}
            </span>
          </div>

          <div className="qr-grid">
            <div>
              <Board fen={data.fens[index]} lastMove={lastMove} interactive={false} />
              <div className="row" style={{ marginTop: 10 }}>
                <button className="btn" onClick={() => setPly(0)}>
                  ⏮
                </button>
                <button className="btn" onClick={() => setPly(Math.max(0, index - 1))}>
                  ‹
                </button>
                <button className="btn" onClick={() => setPly(Math.min(data.steps.length, index + 1))}>
                  ›
                </button>
                <button className="btn" onClick={() => setPly(data.steps.length)}>
                  ⏭
                </button>
                <span className="tiny muted">
                  {index}/{data.steps.length} yurish
                </span>
              </div>
            </div>

            <div className="card qr-list">
              <h4 style={{ marginTop: 0 }}>📊 Asosiy nuqtalar</h4>
              {data.best ? (
                <button
                  className="qr-item is-best"
                  onClick={() => setPly(data.best!.ply)}
                  title="Shu pozitsiyani ko‘rish"
                >
                  🔥 Eng zo‘r zarba: {data.best.ply}-yurishda {data.best.caps} ta dona urildi!
                </button>
              ) : (
                <p className="small muted" style={{ margin: 0 }}>
                  Bu partiyada katta zarba bo‘lmagan — donalar kam urilgan.
                </p>
              )}
              {data.worst ? (
                <button
                  className="qr-item is-warn"
                  onClick={() => setPly(data.worst!.ply)}
                  title="Shu pozitsiyani ko‘rish"
                >
                  ⚠️ E’tibor bering: {data.worst.ply}-yurishda {data.worst.caps} ta donani boy berdingiz
                </button>
              ) : (
                <p className="small muted" style={{ margin: 0 }}>
                  Katta boy berish topilmadi — partiya ehtiyotkor o‘ynalgan.
                </p>
              )}
              <p className="tiny muted" style={{ margin: 0 }}>
                Hisob yurishdagi urilgan donalar soni bo‘yicha. Chuqur baho «To‘liq tahlil»da.
              </p>
            </div>
          </div>

          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn btn-primary" onClick={() => void copyReels()}>
              🎬 {copied ? 'JSON nusxalandi' : 'Reels JSON olish'}
            </button>
            <button
              className="btn"
              onClick={() => downloadJson(`${game?.white ?? 'partiya'}-${roomId}`, reelsJson)}
            >
              ⬇️ JSON yuklab olish
            </button>
            {onFull ? (
              <button className="btn" onClick={() => onFull(roomId)}>
                📜 To‘liq tahlil
              </button>
            ) : null}
          </div>

          <details style={{ marginTop: 10 }}>
            <summary className="tiny muted" style={{ cursor: 'pointer' }}>
              Reels JSON ko‘rinishi
            </summary>
            <pre className="reels-json">{reelsJson}</pre>
          </details>
        </>
      ) : null}
    </Panel>
  );
}
