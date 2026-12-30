import { useCallback, useEffect, useState } from 'react';
import { Panel } from './Panel';
import { useAccount } from '../lib/account';
import { arenaMatch, fetchArena, joinArena, type ArenaInfo } from '../lib/competition';

interface Props {
  onClose: () => void;
  /** Arena xonasi ochildi: PVP taxtasiga o‘tamiz. */
  onPlay: (room: string) => void;
}

function clock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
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

/** "Hafta Chempioni Kubogi" — Arena turniri sahifasi. */
export function Tournament({ onClose, onPlay }: Props) {
  const wallet = useAccount();
  const [info, setInfo] = useState<ArenaInfo | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(Date.now());

  const load = useCallback(async () => {
    const data = await fetchArena();
    setInfo(data.tournament);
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
    <Panel title="🏟 SHASHKIPRO ARENA" onClose={onClose} wide>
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
