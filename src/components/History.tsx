import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Panel } from './Panel';
import { Board } from './Board';
import { GameReview } from './GameReview';
import { START_FEN, applyMove, legalMoves, moveNotation, parseFen, parseMove, toFen } from '../engine/rules';
import { HISTORY_REASON, fetchHistory, fetchHistoryGame, type PvpHistoryGame, type PvpHistoryItem } from '../lib/pvp';
import { PRICE, charge, earnCoins, useAccount } from '../lib/account';
import { chatComplete } from '../lib/chatApi';
import type { SavedGame } from '../lib/saved';
import type { useEngine } from '../lib/useEngine';

type Engine = ReturnType<typeof useEngine>;

interface Props {
  engine: Engine;
  onClose: () => void;
  /** Tarix to'g'ridan-to'g'ri shu o'yin bilan ochiladi (PVP natijasidan). */
  initialId?: string | null;
  /** PREMIUM panelini ochish (qulf oynasidagi tugma). */
  onPremium: () => void;
  /** Do‘kon panelini ochish (tanga yetmaganda). */
  onShop?: () => void;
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

/** PVP o'yinlari tarixi: bepul yurish ko'rinishi va PREMIUM tahlil. */
export function History({ engine, onClose, initialId, onPremium, onShop }: Props) {
  const wallet = useAccount();
  const [items, setItems] = useState<PvpHistoryItem[] | null>(null);
  const [game, setGame] = useState<{ meta: PvpHistoryGame; saved: SavedGame } | null>(null);
  const [ply, setPly] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /** Qulf oynasi: qaysi funksiya bosilgani. */
  const [gate, setGate] = useState<'eval' | 'ai' | 'ai-limit' | null>(null);
  /** PREMIUM: dvigatel baholari. */
  const [evalMode, setEvalMode] = useState(false);
  /** PREMIUM: Ustoz AI javobi. */
  const [ai, setAi] = useState<{ busy: boolean; text: string; error: string | null } | null>(null);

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
    setEvalMode(false);
    setAi(null);
    setPly(saved.moves.length);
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

  const saved = game?.saved ?? null;
  const movesRef = useRef<HTMLDivElement | null>(null);

  // Joriy (oxirgi) yurish tugmalar ro'yxatida doim ko'rinib tursin.
  useEffect(() => {
    const box = movesRef.current;
    if (!box) return;
    const row = box.querySelector<HTMLElement>('.hist-move.current');
    if (!row) return;
    const boxRect = box.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    if (rowRect.top < boxRect.top) box.scrollTop -= boxRect.top - rowRect.top + 8;
    else if (rowRect.bottom > boxRect.bottom) box.scrollTop += rowRect.bottom - boxRect.bottom + 8;
  }, [ply, game?.meta.id]);

  const lastMove = useMemo(() => {
    if (!saved || ply <= 0) return null;
    return parseMove(parseFen(saved.fens[ply - 1]), saved.moves[ply - 1]);
  }, [saved, ply]);

  const startEval = () => {
    if (!wallet.pro) {
      setGate('eval');
      return;
    }
    setEvalMode(true);
  };

  const startAi = async (extra = false) => {
    if (!game) return;
    if (extra && !charge(PRICE.aiAnalysis)) {
      setNote(`Tanganiz yetarli emas. Qo‘shimcha tahlil ${PRICE.aiAnalysis} tanga turadi.`);
      onShop?.();
      return;
    }
    setGate(null);
    setNote(null);
    setAi({ busy: true, text: '', error: null });
    const res = await chatComplete({
      messages: [
        {
          role: 'system',
          content:
            'Sen rus shashkasi (8×8) bo‘yicha ustoz AI-san. Javobni o‘zbek tilida, qisqa yoz: ' +
            '3–5 eng muhim xato yoki yaxshi yurish, oxirida bitta maslahat. Belgilash: ?? qo‘pol xato, ? xato, ✓ yaxshi.',
        },
        {
          role: 'user',
          content:
            `Partiyani tahlil qil. Oq: ${game.meta.white}. Qora: ${game.meta.black}. ` +
            `Natija: ${RESULT_LABEL[game.meta.result]} (${HISTORY_REASON[game.meta.reason] ?? game.meta.reason}). ` +
            `Vaqt: ${game.meta.timeControl}. Yurishlar: ${game.saved.moves.join(' ')}.`,
        },
      ],
      max_tokens: 1200,
      extra: extra || undefined,
    });
    if (res.ok && res.answer) {
      setAi({ busy: false, text: res.answer, error: null });
      return;
    }
    if (extra) earnCoins(PRICE.aiAnalysis, 'refund');
    if (res.code === 'daily-limit') {
      setAi(null);
      setGate('ai-limit');
      return;
    }
    if (res.code === 'premium') {
      setAi(null);
      setGate('ai');
      setNote('Serverda PREMIUM obuna topilmadi. Obunani yangilang.');
      return;
    }
    setAi({ busy: false, text: '', error: res.message ?? 'Ustoz AI javob bermadi.' });
  };

  if (game && evalMode) {
    return (
      <Panel title={`YURISHLAR BAHOSI · ${game.meta.id}`} onClose={onClose} wide>
        <button className="btn btn-mini" onClick={() => setEvalMode(false)} style={{ marginBottom: 10 }}>
          ← Yurishlarga qaytish
        </button>
        <GameReview game={game.saved} engine={engine} onClose={() => setEvalMode(false)} />
      </Panel>
    );
  }

  return (
    <Panel title={game ? `TAHLIL · ${game.meta.id}` : 'O‘YINLAR TARIXI'} onClose={onClose} wide>
      {gate ? (
        <div className="premium-gate" role="dialog" aria-label={gate === 'ai-limit' ? 'Kunlik limit' : 'PREMIUM kerak'}>
          <div className="premium-gate-card">
            {gate === 'ai-limit' ? (
              <>
                <b>⏳ Bugungi bepul tahlil tugadi</b>
                <p className="small" style={{ margin: '8px 0' }}>
                  Oddiy foydalanuvchiga Ustoz AI tahlili kuniga 1 marta bepul. Qo‘shimcha tahlilni{' '}
                  {PRICE.aiAnalysis} tanga evaziga oching yoki PREMIUM oling.
                </p>
                <p className="tiny muted">Balansingiz: {wallet.coins.toLocaleString()} tanga.</p>
                <div className="row" style={{ marginTop: 12 }}>
                  <button className="btn btn-primary" onClick={() => void startAi(true)} disabled={ai?.busy}>
                    🪙 {PRICE.aiAnalysis} tangaga ochish
                  </button>
                  <button
                    className="btn"
                    onClick={() => {
                      setGate(null);
                      onPremium();
                    }}
                  >
                    💎 PREMIUM sotib olish
                  </button>
                  <button className="btn" onClick={() => setGate(null)}>
                    Yopish
                  </button>
                </div>
              </>
            ) : (
              <>
                <b>🔒 Bu funksiya PREMIUM obunasiga kiradi</b>
                <p className="small" style={{ margin: '8px 0' }}>
                  {gate === 'eval'
                    ? '«Yurishlar bahosi» yurish sifatini, xatolarni va eng yaxshi yurishni ko‘rsatadi.'
                    : '«Ustoz AI bilan tahlil» partiyani AI ustoz bilan ko‘rib chiqadi.'}
                </p>
                <p className="tiny muted">Yurishlar tarixi va yurishlarni ko‘rish bepul.</p>
                <div className="row" style={{ marginTop: 12 }}>
                  <button
                    className="btn btn-primary"
                    onClick={() => {
                      setGate(null);
                      onPremium();
                    }}
                  >
                    💎 PREMIUM sotib olish
                  </button>
                  <button className="btn" onClick={() => setGate(null)}>
                    Yopish
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}

      {game && saved ? (
        <>
          <button className="btn btn-mini" onClick={() => setGame(null)} style={{ marginBottom: 10 }}>
            ← Tarixga qaytish
          </button>

          <div className="hist-head">
            <b>{game.meta.white} — {game.meta.black}</b>
            <span className="tiny muted">
              {new Date(game.meta.playedAt).toLocaleString()} · {game.meta.timeControl} ·{' '}
              {HISTORY_REASON[game.meta.reason] ?? game.meta.reason} · {saved.moves.length} yurish ·{' '}
              <b className={`hist-res ${game.meta.result}`}>{RESULT_LABEL[game.meta.result]}</b>
            </span>
          </div>

          <div className="hist-board">
            <Board fen={saved.fens[ply]} lastMove={lastMove} interactive={false} />
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn" onClick={() => setPly(0)} title="Boshiga">
                |◀
              </button>
              <button className="btn" onClick={() => setPly((i) => Math.max(0, i - 1))} title="Orqaga">
                ‹
              </button>
              <button
                className="btn"
                onClick={() => setPly((i) => Math.min(saved.moves.length, i + 1))}
                title="Oldinga"
              >
                ›
              </button>
              <button className="btn" onClick={() => setPly(saved.moves.length)} title="Oxiriga">
                ▶|
              </button>
              <span className="tiny muted">
                {ply}/{saved.moves.length} yurish
              </span>
            </div>
          </div>

          <div className="card" style={{ marginTop: 12 }}>
            <h4 style={{ marginTop: 0 }}>Yurishlar</h4>
            <div className="hist-moves" ref={movesRef}>
              {saved.moves.map((uci, i) => (
                <button
                  key={i}
                  className={`hist-move ${i === ply - 1 ? 'current' : ''}`}
                  onClick={() => setPly(i + 1)}
                >
                  <span className="tiny muted">{Math.floor(i / 2) + 1}.</span>
                  <span className="mono">{uci}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="row" style={{ marginTop: 12 }}>
            <button className="btn btn-primary" onClick={startEval}>
              {wallet.pro ? '📊 Yurishlar bahosi' : '🔒 📊 Yurishlar bahosi'}
            </button>
            <button className="btn" onClick={() => void startAi()} disabled={ai?.busy}>
              {wallet.pro ? '🤖 Ustoz AI bilan tahlil' : '🤖 Ustoz AI bilan tahlil (kuniga 1 bepul)'}
            </button>
            {wallet.pro ? null : (
              <span className="tiny muted">
                Ustoz AI — kuniga 1 ta bepul, keyin {PRICE.aiAnalysis} tanga yoki PREMIUM. «Yurishlar bahosi» — PREMIUM
                obunasida.
              </span>
            )}
          </div>

          {ai ? (
            <div className="card" style={{ marginTop: 12 }}>
              <h4 style={{ marginTop: 0 }}>🤖 Ustoz AI</h4>
              {ai.busy ? (
                <p className="small muted" style={{ margin: 0 }}>Ustoz o‘ylayapti…</p>
              ) : ai.error ? (
                <div className="feedback bad">{ai.error}</div>
              ) : (
                <p className="small" style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{ai.text}</p>
              )}
            </div>
          ) : null}
        </>
      ) : (
        <>
          <p className="small muted" style={{ marginTop: 0 }}>
            Onlayn (PVP) o‘yinlaringiz shu yerda. O‘yinni bosing — yurishlarni oldinga va orqaga ko‘chirib
            bepul ko‘rasiz. Yurishlar bahosi — PREMIUM obunasida, Ustoz AI esa kuniga 1 ta bepul.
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
                  <span className="tiny muted">
                    {busyId === item.id ? 'Yuklanmoqda…' : new Date(item.playedAt).toLocaleString()}
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
