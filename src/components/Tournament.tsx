import { useCallback, useEffect, useState } from 'react';
import { Panel } from './Panel';
import { useAccount } from '../lib/account';
import { arenaMatch, fetchArena, fetchRecentResults, joinArena, type ArenaInfo, type ArenaResult } from '../lib/competition';

interface Props {
  onClose?: () => void;
  /** Arena xonasi ochildi: PVP taxtasiga o‘tamiz. */
  onPlay: (room: string) => void;
  /** `true` — «Turnir» bo‘limida sahifa ichida ko‘rinadi (modal emas). */
  inline?: boolean;
}

function clock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const d = Math.floor(total / 86_400);
  const h = Math.floor((total % 86_400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (d > 0) return `${d} kun ${h} soat ${m} daq`;
  if (h > 0) return `${h} soat ${m} daq ${s} sek`;
  return `${m} daq ${s} sek`;
}

function whenText(iso: string): string {
  try {
    return new Date(iso).toLocaleString('uz-UZ', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

const MEDALS = ['🥇', '🥈', '🥉'];
const MEDAL_NAMES = ['Oltin medal', 'Kumush medal', 'Bronza medal'];

/** Tugagan turnir Top-3 sovrini matni. */
function prizeOf(result: ArenaResult, place: number): string {
  if (result.kind === 'daily') return `+${result.prizeCoins[place - 1] ?? 0} valyuta`;
  if (result.kind === 'monthly') {
    return `+${result.prizeCoins[place - 1] ?? 0} valyuta · ${MEDALS[place - 1] ?? ''} ${MEDAL_NAMES[place - 1] ?? ''}`;
  }
  const base = result.prizeElo || 50;
  const elo = [base, Math.round(base * 0.6), Math.round(base * 0.4)][place - 1] ?? 0;
  return `+${elo} ELO`;
}

function kindLabel(kind: string): string {
  if (kind === 'daily') return 'Kunlik Arena';
  if (kind === 'monthly') return 'Oylik turnir';
  return 'Haftalik Arena';
}

/** "Hafta Chempioni Kubogi" — Arena turniri sahifasi. */
export function Tournament({ onClose, onPlay, inline = false }: Props) {
  const wallet = useAccount();
  const [info, setInfo] = useState<ArenaInfo | null>(null);
  const [results, setResults] = useState<ArenaResult[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(Date.now());

  const load = useCallback(async () => {
    const [data, recent] = await Promise.all([fetchArena(), fetchRecentResults()]);
    setInfo(data.tournament);
    setResults(recent);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 12_000);
    return () => window.clearInterval(timer);
  }, [load]);

  useEffect(() => {
    const timer = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const left = info ? Math.max(0, info.leftMs - (tick - info.serverNow)) : 0;
  const status = info?.status ?? 'none';
  const kind = info?.kind ?? 'weekly';
  const coins = info?.prizeCoins ?? [];

  const play = async () => {
    if (!info || busy) return;
    setBusy(true);
    setNote(null);
    const joined = await joinArena(info.id, wallet.region);
    if (!joined.ok) {
      setBusy(false);
      setNote(joined.message ?? 'Turnirga yozilib bo‘lmadi.');
      return;
    }
    const match = await arenaMatch(info.id);
    setBusy(false);
    if (match.ok && match.room?.id) {
      onPlay(match.room.id);
      return;
    }
    setNote(match.message ?? 'Raqib topilmadi. Qayta urinib ko‘ring.');
  };

  return (
    <Panel title="🏟 SHASHKIPRO ARENA — TURNIRLAR" onClose={onClose} wide inline={inline}>
      {loading ? <p className="tiny muted">Yuklanmoqda…</p> : null}

      {info ? (
        <>
          <div className="card arena-card">
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h3 style={{ margin: 0 }}>{info.name}</h3>
                <p className="tiny muted" style={{ margin: '4px 0 0' }}>
                  {status === 'active'
                    ? '🔴 Jonli'
                    : status === 'upcoming'
                      ? '⏳ Boshlanmagan'
                      : '✅ Tugagan'}{' '}
                  · {info.durationMin} daqiqa
                </p>
              </div>
              <div className="arena-timer" aria-label="Qolgan vaqt">
                <b>{status === 'active' ? clock(left) : status === 'upcoming' ? whenText(info.startsAt) : '0:00'}</b>
                <span className="tiny muted">{status === 'active' ? 'qoldi' : status === 'upcoming' ? 'boshlanadi' : 'yakun'}</span>
              </div>
            </div>

            <ul className="acct-rules arena-rules">
              <li>G‘alaba +3 ochko · durang +1 · mag‘lubiyat 0.</li>
              <li>Ketma-ket 2 g‘alabadan keyingi g‘alaba +4 (🔥 Olovli seriya).</li>
              {kind === 'daily' ? (
                <li>
                  1-o‘rin +{coins[0] ?? 100} valyuta, 2-o‘rin +{coins[1] ?? 50}, 3-o‘rin +{coins[2] ?? 25} valyuta.
                </li>
              ) : kind === 'monthly' ? (
                <li>
                  1-o‘rin +{coins[0] ?? 1000} valyuta va 🥇 Oltin medal, 2-o‘rin +{coins[1] ?? 500} va 🥈 Kumush medal,
                  3-o‘rin +{coins[2] ?? 250} va 🥉 Bronza medal.
                </li>
              ) : (
                <li>
                  1-o‘rin +{info.prizeElo} ELO, 2-o‘rin +{Math.round(info.prizeElo * 0.6)}, 3-o‘rin +
                  {Math.round(info.prizeElo * 0.4)} ELO va «👑 Hafta Chempioni» nishoni.
                </li>
              )}
            </ul>

            {info.me ? (
              <p className="tiny" style={{ margin: '0 0 8px' }}>
                Siz: <b>#{info.me.rank}</b> · {info.me.points} ochko · {info.me.games} partiya
                {info.me.streak >= 2 ? ' · 🔥 seriya' : ''}
              </p>
            ) : null}

            <button className="btn btn-primary" onClick={() => void play()} disabled={busy || status !== 'active'}>
              {busy ? 'Raqib qidirilmoqda…' : status === 'active' ? '⚔️ Turnirda o‘ynash' : 'Turnir faol emas'}
            </button>
            {note ? <div className="acct-msg bad">{note}</div> : null}
          </div>

          <div className="card rating-list">
            <div className="rating-list-head">
              <b>Jonli jadval</b>
              <span className="tiny muted">{info.standings.length} o‘yinchi</span>
            </div>
            {info.standings.length ? (
              info.standings.map((row, index) => (
                <div key={row.pid} className={`rating-row${info.me?.pid === row.pid ? ' is-me' : ''}`}>
                  <span className="rating-rank">{MEDALS[index] ?? index + 1}</span>
                  <span className="rating-name">
                    <b>
                      {row.medal ? `${row.medal} ` : ''}
                      {row.name}
                    </b>
                    <span className="tiny muted">
                      {row.region ? `${row.region} · ` : ''}
                      {row.games} partiya{row.streak >= 2 ? ' · 🔥' : ''}
                    </span>
                  </span>
                  <span className="rating-elo">{row.points}</span>
                </div>
              ))
            ) : (
              <p className="tiny muted">Hali hech kim o‘ynamadi. Birinchi bo‘ling!</p>
            )}
          </div>

          <div className="card rating-list">
            <div className="rating-list-head">
              <b>📋 So‘nggi natijalar</b>
              <span className="tiny muted">oxirgi 3 kun</span>
            </div>
            {results.length ? (
              results.map((result) => (
                <div key={result.id} style={{ padding: '8px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <b>{result.name}</b>
                    <span className="tiny muted">
                      {kindLabel(result.kind)} · {whenText(result.finishedAt)}
                    </span>
                  </div>
                  {result.standings.length ? (
                    result.standings.slice(0, 10).map((row, index) => (
                      <div key={row.pid} className="rating-row">
                        <span className="rating-rank">{MEDALS[index] ?? index + 1}</span>
                        <span className="rating-name">
                          <b>
                            {row.medal ? `${row.medal} ` : ''}
                            {row.name}
                          </b>
                          <span className="tiny muted">
                            {row.region ? `${row.region} · ` : ''}
                            {row.points} ochko · {row.games} partiya
                          </span>
                        </span>
                        <span className="rating-elo">
                          {index < 3 ? <span className="tiny muted">{prizeOf(result, index + 1)}</span> : null}
                        </span>
                      </div>
                    ))
                  ) : (
                    <p className="tiny muted" style={{ margin: '4px 0 0' }}>
                      Bu turnirda ishtirokchi bo‘lmadi.
                    </p>
                  )}
                </div>
              ))
            ) : (
              <p className="tiny muted" style={{ margin: 0 }}>
                Hozircha tugagan turnir yo‘q. Natijalar 3 kun saqlanadi, keyin o‘chiriladi — medallar va valyutalar
                profilingizda qoladi.
              </p>
            )}
          </div>
        </>
      ) : !loading ? (
        <div className="card">
          <p className="tiny muted">Turnir ma’lumoti yuklanmadi. Birozdan so‘ng qayta urinib ko‘ring.</p>
          <button className="btn btn-mini" onClick={() => void load()}>
            Qayta yuklash
          </button>
        </div>
      ) : null}
    </Panel>
  );
}
