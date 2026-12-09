import { useCallback, useEffect, useRef, useState } from 'react';
import { Play } from './components/Play';
import { FreeBoard } from './components/FreeBoard';
import { CoachChat } from './components/CoachChat';
import { Puzzles } from './components/Puzzles';
import { Library } from './components/Library';
import { Import } from './components/Import';
import { useEngine } from './lib/useEngine';
import type { ArchiveGame, EndgameStudy, Meta, OpeningsData, Puzzle } from './lib/types';
import { START_FEN } from './engine/rules';

type Live = { fen: string; moves: string[]; side: 'white' | 'black' };

type Tab = 'play' | 'free' | 'puzzles' | 'library' | 'data';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'play', label: 'O‘yin' },
  { id: 'free', label: 'Erkin doska' },
  { id: 'puzzles', label: 'Masalalar' },
  { id: 'library', label: 'Kutubxona' },
  { id: 'data', label: 'Baza va PDN' },
];

interface Data {
  meta: Meta;
  openings: OpeningsData;
  tactics: Puzzle[];
  endgames: EndgameStudy[];
  games: ArchiveGame[];
}

const base = import.meta.env.BASE_URL;
const getJson = <T,>(file: string) => fetch(`${base}data/${file}`).then((r) => r.json() as Promise<T>);

export default function App() {
  const [tab, setTab] = useState<Tab>('play');
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live, setLive] = useState<Live>({ fen: START_FEN, moves: [], side: 'white' });
  const [chatOpen, setChatOpen] = useState(false);
  const [arrow, setArrow] = useState<{ from: number; to: number } | null>(null);
  const arrowTimer = useRef<number | null>(null);
  const engine = useEngine();

  const onLive = useCallback((state: Live) => setLive(state), []);
  const showArrow = useCallback((next: { from: number; to: number } | null) => {
    if (arrowTimer.current) window.clearTimeout(arrowTimer.current);
    setArrow(next);
    if (next) arrowTimer.current = window.setTimeout(() => setArrow(null), 8000);
  }, []);

  useEffect(() => {
    Promise.all([
      getJson<Meta>('meta.json'),
      getJson<OpeningsData>('openings.json'),
      getJson<Puzzle[]>('tactics.json'),
      getJson<EndgameStudy[]>('endgames.json'),
      getJson<ArchiveGame[]>('games.json'),
    ])
      .then(([meta, openings, tactics, endgames, games]) => setData({ meta, openings, tactics, endgames, games }))
      .catch((e) => setError(String(e)));
  }, []);

  return (
    <div className="app">
      <header className="hdr">
        <div className="brand">
          <div className="logo" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <circle cx="12" cy="8.4" r="4.2" />
              <circle cx="12" cy="15.8" r="6" />
              <path d="M6 21.6h12v1.6H6z" />
            </svg>
          </div>
          <div>
            <h1>Shashki Pro</h1>
            <p>Rus shashkasi — professional o‘quv platformasi · 8×8, 64 katak</p>
          </div>
        </div>
        <div className="hdr-stats">
          <div className="stat-chip">
            <b>{data ? data.meta.games.toLocaleString() : '—'}</b>
            real partiya
          </div>
          <div className="stat-chip">
            <b>{data ? data.meta.positions.toLocaleString() : '—'}</b>
            pozitsiya
          </div>
          <div className="stat-chip">
            <b>{data ? data.meta.puzzles.toLocaleString() : '—'}</b>
            masala
          </div>
        </div>
      </header>

      <nav className="nav">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
            {t.label}
            {t.id === 'puzzles' && data ? <span className="badge">{data.meta.puzzles.toLocaleString()}</span> : null}
          </button>
        ))}
      </nav>

      {error ? (
        <div className="card">
          <h3>Ma’lumot yuklanmadi</h3>
          <p className="small muted">
            {error}. Avval <code>bun scripts/build-db.ts</code> buyrug‘ini ishga tushiring.
          </p>
        </div>
      ) : null}

      {!data && !error ? (
        <div className="card">
          <p className="muted">Baza yuklanmoqda…</p>
        </div>
      ) : null}

      {data ? (
        <>
          {tab === 'play' ? <Play engine={engine} onLive={onLive} externalArrow={arrow} /> : null}
          {tab === 'free' ? <FreeBoard engine={engine} onLive={onLive} /> : null}
          {tab === 'puzzles' ? <Puzzles counts={data.meta.puzzlesByLevel} /> : null}
          {tab === 'library' ? (
            <Library openings={data.openings} tactics={data.tactics} endgames={data.endgames} />
          ) : null}
          {tab === 'data' ? <Import meta={data.meta} games={data.games} /> : null}
        </>
      ) : null}

      {!chatOpen ? (
        <button className="coach-fab" onClick={() => setChatOpen(true)} title="Ustoz AI bilan suhbat">
          Ustoz AI
        </button>
      ) : null}

      {chatOpen && data ? (
        <CoachChat
          engine={engine}
          live={live}
          openings={data.openings}
          side={live.side}
          onArrow={showArrow}
          onClose={() => setChatOpen(false)}
        />
      ) : null}

      <footer className="footer">
        <div>
          Manba: lidraughts.org ochiq partiya eksportlari (Russian draughts, GameType 25) · barcha yurishlar
          dvigatel bilan qayta o‘ynab tekshirilgan.
        </div>
        <div>Minimax + Alpha-Beta · rus shashkasi qoidalari 100% qo‘llanadi.</div>
      </footer>
    </div>
  );
}
