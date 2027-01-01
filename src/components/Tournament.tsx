import { useCallback, useEffect, useState } from 'react';
import { Panel } from './Panel';
import { useAccount, isPro, charge, earnCoins } from '../lib/account';
import { PRICE } from '../lib/account';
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
const CACHE_KEY = 'shashki.arena.cache.v1';

interface ArenaCache {
  info: ArenaInfo | null;
  monthly: ArenaInfo | null;
  upcoming: ArenaInfo[];
  results: ArenaResult[];
}

function readArenaCache(): ArenaCache | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ArenaCache> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      info: parsed.info ?? null,
      monthly: parsed.monthly ?? null,
      upcoming: Array.isArray(parsed.upcoming) ? parsed.upcoming : [],
      results: Array.isArray(parsed.results) ? parsed.results : [],
    };
  } catch {
    return null;
  }
}

function writeArenaCache(cache: ArenaCache) {
  try {
    window.localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* localStorage yo‘q bo‘lsa ham turnir ishlaydi */
  }
}

/** Tugagan turnir Top-3 sovrini matni. */
function prizeOf(result: ArenaResult, place: number): string {
  if (result.kind === 'daily') return `+${result.prizeCoins[place - 1] ?? 0} tanga`;
  if (result.kind === 'monthly') {
    return `+${result.prizeCoins[place - 1] ?? 0} tanga · ${MEDALS[place - 1] ?? ''} ${MEDAL_NAMES[place - 1] ?? ''}`;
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
  const [cached] = useState<ArenaCache | null>(() => readArenaCache());
  const [info, setInfo] = useState<ArenaInfo | null>(cached?.info ?? null);
  const [monthly, setMonthly] = useState<ArenaInfo | null>(cached?.monthly ?? null);
  const [upcoming, setUpcoming] = useState<ArenaInfo[]>(cached?.upcoming ?? []);
  const [results, setResults] = useState<ArenaResult[]>(cached?.results ?? []);
  const [note, setNote] = useState<{ id: string; text: string; ok?: boolean } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(!cached);
  const [tick, setTick] = useState(Date.now());

  const load = useCallback(async () => {
    const [data, recent] = await Promise.all([fetchArena(), fetchRecentResults()]);
    if (data.ok) {
      setInfo(data.tournament);
      setMonthly(data.monthly);
      setUpcoming(data.upcoming);
      if (recent.ok) setResults(recent.results);
      const previous = readArenaCache();
      writeArenaCache({
        info: data.tournament,
        monthly: data.monthly,
        upcoming: data.upcoming,
        results: recent.ok ? recent.results : (previous?.results ?? []),
      });
    } else if (recent.ok) {
      setResults(recent.results);
      const previous = readArenaCache();
      if (previous) writeArenaCache({ ...previous, results: recent.results });
    }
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

  const play = async (target: ArenaInfo) => {
    if (busyId) return;
    setBusyId(target.id);
    setNote(null);
    const entryFee = target.status === 'upcoming' ? PRICE.tournament : PRICE.arena;
    const charged = !isPro() && entryFee > 0;
    if (charged && !charge(entryFee)) {
      setBusyId(null);
      setNote({ id: target.id, text: `Turnirga kirish ${entryFee} tanga turadi. Balansingizda yetarli tanga yo‘q.` });
      return;
    }
    const joined = await joinArena(target.id, wallet.region);
    if (!joined.ok) {
      if (charged) earnCoins(entryFee, 'refund');
      setBusyId(null);
      setNote({ id: target.id, text: joined.message ?? 'Turnirga yozilib bo‘lmadi.' });
      return;
    }
    // Boshlanmagan turnirga faqat oldindan yoziladi.
    if (target.status === 'upcoming') {
      setBusyId(null);
      await load();
      setNote({ id: target.id, text: 'Siz turnirga oldindan yozildingiz. Boshlanishida eslatma keladi.', ok: true });
      return;
    }
    const match = await arenaMatch(target.id);
    setBusyId(null);
    if (match.ok && match.room?.id) {
      onPlay(match.room.id);
      return;
    }
    setNote({ id: target.id, text: match.message ?? 'Raqib topilmadi. Qayta urinib ko‘ring.' });
  };

  const cards = [info, monthly, ...upcoming].filter(
    (entry, index, list): entry is ArenaInfo => Boolean(entry) && list.findIndex((item) => item?.id === entry?.id) === index,
  );

  return (
    <Panel title="🏟 SHASHKIPRO ARENA — TURNIRLAR" onClose={onClose} wide inline={inline}>
      {loading ? <p className="tiny muted">Yuklanmoqda…</p> : null}

      {cards.length ? (
        <>
          {cards.map((entry) => {
            const left = Math.max(0, entry.leftMs - (tick - entry.serverNow));
            const status = entry.status;
            const kind = entry.kind ?? 'weekly';
            const coins = entry.prizeCoins ?? [];
            const busy = busyId === entry.id;
            return (
              <div key={entry.id}>
                <div className="card arena-card">
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <h3 style={{ margin: 0 }}>{entry.name}</h3>
                      <p className="tiny muted" style={{ margin: '4px 0 0' }}>
                        {status === 'active'
                          ? '🔴 Jonli'
                          : status === 'upcoming'
                            ? '⏳ Boshlanmagan'
                            : '✅ Tugagan'}{' '}
                        · {entry.durationMin} daqiqa
                      </p>
                    </div>
                    <div className="arena-timer" aria-label="Qolgan vaqt">
                      <b>
                        {status === 'active' ? clock(left) : status === 'upcoming' ? whenText(entry.startsAt) : '0:00'}
                      </b>
                      <span className="tiny muted">
                        {status === 'active' ? 'qoldi' : status === 'upcoming' ? 'boshlanadi' : 'yakun'}
                      </span>
                    </div>
                  </div>

                  <p className="tiny" style={{ margin: '4px 0 8px' }}>
                    Mukofot: {kind === 'daily'
                      ? `+${coins[0] ?? 100} tanga (1-o‘rin)`
                      : kind === 'monthly'
                        ? `+${coins[0] ?? 1000} tanga + 🥇 (1-o‘rin)`
                        : `+${entry.prizeElo} ELO (1-o‘rin)`}
                  </p>

                  <details className="tourn-details">
                    <summary>Qoidalar</summary>
                    <ul className="acct-rules arena-rules">
                      <li>G‘alaba +3 ochko · durang +1 · mag‘lubiyat 0.</li>
                      <li>Turnirga kirish: {PRICE.tournament} tanga · arena o‘yini: {PRICE.arena} tanga (PREMIUM bepul).</li>
                      <li>Ketma-ket 2 g‘alabadan keyingi g‘alaba +4 (🔥 Olovli seriya).</li>
                      {kind === 'daily' ? (
                        <li>
                          1-o‘rin +{coins[0] ?? 100} tanga, 2-o‘rin +{coins[1] ?? 50}, 3-o‘rin +{coins[2] ?? 25} tanga.
                        </li>
                      ) : kind === 'monthly' ? (
                        <li>
                          1-o‘rin +{coins[0] ?? 1000} tanga va 🥇 Oltin medal, 2-o‘rin +{coins[1] ?? 500} va 🥈 Kumush
                          medal, 3-o‘rin +{coins[2] ?? 250} va 🥉 Bronza medal.
                        </li>
                      ) : (
                        <li>
                          1-o‘rin +{entry.prizeElo} ELO, 2-o‘rin +{Math.round(entry.prizeElo * 0.6)}, 3-o‘rin +
                          {Math.round(entry.prizeElo * 0.4)} ELO va «👑 Hafta Chempioni» nishoni.
                        </li>
                      )}
                    </ul>
                  </details>

                  {entry.me ? (
                    <p className="tiny" style={{ margin: '0 0 8px' }}>
                      Siz: <b>#{entry.me.rank}</b> · {entry.me.points} ochko · {entry.me.games} partiya
                      {entry.me.streak >= 2 ? ' · 🔥 seriya' : ''}
                    </p>
                  ) : null}

                  <button
                    className="btn btn-primary"
                    onClick={() => void play(entry)}
                    disabled={Boolean(busyId) || status === 'finished' || (status === 'upcoming' && entry.joined)}
                  >
                    {status === 'active'
                      ? busy
                        ? 'Raqib qidirilmoqda…'
                        : '⚔️ Turnirda o‘ynash'
                      : status === 'upcoming'
                        ? entry.joined
                          ? '✅ Oldindan yozilgansiz'
                          : '📝 Oldindan yozilish'
                        : 'Turnir faol emas'}
                  </button>
                  {note?.id === entry.id ? (
                    <div className={`acct-msg ${note.ok ? 'ok' : 'bad'}`}>{note.text}</div>
                  ) : null}
                </div>

                {status !== 'upcoming' ? (
                  <details className="tourn-details">
                    <summary>Jonli jadval ({entry.standings.length})</summary>
                    <div className="card rating-list" style={{ marginTop: 8 }}>
                  {entry.standings.length ? (
                    entry.standings.map((row, index) => (
                      <div key={row.pid} className={`rating-row${entry.me?.pid === row.pid ? ' is-me' : ''}`}>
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
                  </details>
                ) : null}
              </div>
            );
          })}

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
                      <div key={row.pid} className="rating-row tourn-result-row">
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
                Hozircha tugagan turnir yo‘q. Natijalar 3 kun saqlanadi, keyin o‘chiriladi — medallar va tangalar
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
