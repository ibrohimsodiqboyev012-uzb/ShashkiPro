import { useEffect, useMemo, useState } from 'react';
import { Board } from './Board';
import { PuzzleRunner } from './PuzzleRunner';
import {
  START_FEN,
  applyMove,
  moveNotation,
  parseFen,
  parseMove,
  positionKey,
  startPosition,
  toFen,
} from '../engine/rules';
import type { EndgameStudy, OpeningsData, Puzzle } from '../lib/types';

const TABS = [
  { id: 'debuts', label: 'Klassik debyutlar' },
  { id: 'tree', label: 'Haqiqiy o‘yinlar daraxti' },
  { id: 'tactics', label: 'Taktik kombinatsiyalar' },
  { id: 'endgames', label: 'Endshpillar' },
] as const;

type TabId = (typeof TABS)[number]['id'];

interface Props {
  openings: OpeningsData;
  tactics: Puzzle[];
  endgames: EndgameStudy[];
}

function positionsOf(moves: string[], startFen = START_FEN) {
  let pos = parseFen(startFen);
  const fens = [toFen(pos)];
  const applied = [];
  for (const m of moves) {
    const move = parseMove(pos, m);
    if (!move) break;
    applied.push(move);
    pos = applyMove(pos, move);
    fens.push(toFen(pos));
  }
  return { fens, moves: applied.map(moveNotation) };
}

export function Library({ openings, tactics, endgames }: Props) {
  const [tab, setTab] = useState<TabId>('debuts');

  return (
    <div>
      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'debuts' ? <Debuts openings={openings} /> : null}
      {tab === 'tree' ? <OpeningTree openings={openings} /> : null}
      {tab === 'tactics' ? <Tactics tactics={tactics} /> : null}
      {tab === 'endgames' ? <Endgames endgames={endgames} /> : null}
    </div>
  );
}

function Debuts({ openings }: { openings: OpeningsData }) {
  const [query, setQuery] = useState('');
  const [id, setId] = useState(openings.classic[0]?.id ?? '');
  // most-played openings first: the list stays useful instead of alphabetical noise
  const sorted = useMemo(
    () => [...openings.classic].sort((a, b) => (b.cover ?? 0) - (a.cover ?? 0)),
    [openings.classic],
  );
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter((o) => `${o.uz} ${o.name} ${o.moves}`.toLowerCase().includes(q));
  }, [sorted, query]);
  const opening = filtered.find((o) => o.id === id) ?? filtered[0] ?? sorted[0];
  const [ply, setPly] = useState(0);

  const view = useMemo(() => {
    if (!opening) return { fens: [START_FEN], moves: [] as string[] };
    return positionsOf(opening.moves.split(/\s+/));
  }, [opening]);

  useEffect(() => {
    setPly(0);
  }, [opening?.id]);

  if (!opening) return <p className="muted">Debyutlar topilmadi.</p>;

  const index = Math.min(ply, view.fens.length - 1);

  return (
    <div className="library debuts">
      <div className="debuts-picker">
        <input
          type="search"
          placeholder="Debyut qidirish…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          value={opening.id}
          onChange={(e) => {
            setId(e.target.value);
            setPly(0);
          }}
        >
          {filtered.map((o) => (
            <option key={o.id} value={o.id}>
              {o.uz}
            </option>
          ))}
        </select>
      </div>
      <div className="card library-side">
        <input
          type="search"
          placeholder="Debyut qidirish…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="list" style={{ marginTop: 10, maxHeight: 380 }}>
          {filtered.map((o) => (
            <button
              key={o.id}
              className={`item ${o.id === opening.id ? 'active' : ''}`}
              onClick={() => {
                setId(o.id);
                setPly(0);
              }}
            >
              <span className="title">{o.uz}</span>
              <span className="sub">
                {o.moves.split(' ').length} yurish{o.cover ? ` · ${o.cover} real partiya` : ''}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="library-main">
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="spread">
            <div>
              <h3 style={{ marginBottom: 4 }}>{opening.uz}</h3>
              <div className="small muted">{opening.name}</div>
            </div>
            <div className="row">
              <span className="badge-soft badge-gold">{opening.cover} partiya</span>
              <span className="badge-soft">{opening.moves.split(' ').length} yurish</span>
            </div>
          </div>
          <p className="small" style={{ lineHeight: 1.6, marginBottom: 0 }}>
            {opening.idea}
          </p>
          <div className="progress-badge" style={{ marginTop: 12 }}>
            <span>Yurish bo‘ylab</span>
            <span className="badge-soft">
              {index} / {view.moves.length}
            </span>
          </div>
          <div className="progress-line" style={{ marginTop: 6 }}>
            <i style={{ width: `${view.moves.length ? (index / view.moves.length) * 100 : 0}%` }} />
          </div>
        </div>

        <div className="grid-2">
          <div>
            <Board
              fen={view.fens[index]}
              lastMove={index > 0 ? parseMove(parseFen(view.fens[index - 1]), view.moves[index - 1]) : null}
              interactive={false}
            />
          </div>
          <div className="card">
            <h3>Yurishlar</h3>
            <div className="moves" style={{ gridTemplateColumns: '26px 1fr 1fr', maxHeight: 220 }}>
              {view.moves.map((m, i) => (
                <span key={i} className={`mv ${i === index - 1 ? 'current' : ''}`} style={{ gridColumn: i % 2 === 0 ? 2 : 3 }}>
                  {i % 2 === 0 ? `${Math.floor(i / 2) + 1}. ` : ''}
                  {m}
                </span>
              ))}
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn" onClick={() => setPly(0)}>
                ⏮
              </button>
              <button className="btn" onClick={() => setPly(Math.max(0, index - 1))}>
                ‹
              </button>
              <button className="btn" onClick={() => setPly(Math.min(view.moves.length, index + 1))}>
                ›
              </button>
              <button className="btn" onClick={() => setPly(view.moves.length)}>
                ⏭
              </button>
            </div>
            <p className="tiny muted" style={{ marginBottom: 0, marginTop: 12 }}>
              Debyut yurishlari dvigatel tomonidan tekshirilgan: {opening.moves}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function toMove(view: { fens: string[]; moves: string[] }, index: number) {
  if (index <= 0) return null;
  return parseMove(parseFen(view.fens[index - 1]), view.moves[index - 1]);
}

function OpeningTree({ openings }: { openings: OpeningsData }) {
  const startKey = useMemo(() => positionKey(startPosition()), []);
  const [keys, setKeys] = useState<string[]>([startKey]);
  const [moves, setMoves] = useState<string[]>([]);
  const currentKey = keys[keys.length - 1];
  const node = openings.tree[currentKey];
  const edges = node ? Object.entries(node.moves).sort((a, b) => b[1].n - a[1].n) : [];
  const total = node?.games || edges.reduce((n, [, e]) => n + e.n, 0) || 1;

  return (
    <div className="library">
      <div className="card library-side">
        <h3>Haqiqiy bazadan debyut daraxti</h3>
        <p className="small muted" style={{ marginTop: 0 }}>
          Har bir tugun — lidraughts’dagi real rus shashkasi partiyalaridan olingan pozitsiya. Yurishni tanlab,
          daraxt bo‘ylab yuring.
        </p>
        <div className="kv">
          <div>
            <b>{node?.games ?? 0}</b>
            <span>shu pozitsiya</span>
          </div>
          <div>
            <b>{edges.length}</b>
            <span>davomlar</span>
          </div>
          <div>
            <b>{Object.keys(openings.tree).length}</b>
            <span>tugunlar</span>
          </div>
        </div>
      </div>

      <div className="library-main">
        <div className="breadcrumb">
          <button onClick={() => { setKeys([startKey]); setMoves([]); }}>boshlanish</button>
          {moves.map((m, i) => (
            <span key={i}>/ {m}</span>
          ))}
        </div>
        <div className="grid-2">
          <Board fen={node?.fen ?? START_FEN} interactive={false} />
          <div className="card">
            <h3>Davomlar</h3>
            {edges.length === 0 ? (
              <p className="small muted">Bu tugunda boshqa davom yo‘q.</p>
            ) : (
              <div className="tree-moves">
                {edges.map(([notation, edge]) => {
                  const share = edge.n / total;
                  return (
                    <button
                      key={notation}
                      onClick={() => {
                        setKeys([...keys, positionKey(parseFen(edge.fen))]);
                        setMoves([...moves, notation]);
                      }}
                    >
                      <span className="mono">{notation}</span>
                      <span className="bar">
                        <i className="w" style={{ width: `${(edge.w / Math.max(1, edge.n)) * 100}%` }} />
                        <i className="d" style={{ width: `${(edge.d / Math.max(1, edge.n)) * 100}%` }} />
                        <i className="b" style={{ width: `${(edge.b / Math.max(1, edge.n)) * 100}%` }} />
                      </span>
                      <span className="tiny muted">
                        {edge.n} ({Math.round(share * 100)}%) · {edge.w}-{edge.d}-{edge.b}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
            <div className="row" style={{ marginTop: 14 }}>
              <button
                className="btn"
                disabled={keys.length < 2}
                onClick={() => {
                  setKeys(keys.slice(0, -1));
                  setMoves(moves.slice(0, -1));
                }}
              >
                ← Orqaga
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Tactics({ tactics }: { tactics: Puzzle[] }) {
  const [id, setId] = useState(tactics[0]?.id ?? '');
  const puzzle = tactics.find((p) => p.id === id) ?? tactics[0];
  if (!puzzle) return <p className="muted">Taktik masalalar topilmadi.</p>;
  return (
    <div className="library">
      <div className="card library-side">
        <h3>Zarb va tuzoqlar</h3>
        <div className="list">
          {tactics.map((p) => (
            <button key={p.id} className={`item ${p.id === puzzle.id ? 'active' : ''}`} onClick={() => setId(p.id)}>
              <span className="title">
                {p.theme} · {p.caps} tosh
              </span>
              <span className="sub">
                {p.src.w} — {p.src.b} · {p.score >= 5000 ? 'To‘liq yutish' : `+${(p.score / 100).toFixed(1)}`}
              </span>
            </button>
          ))}
        </div>
      </div>
      <PuzzleRunner
        key={puzzle.id}
        fen={puzzle.fen}
        line={puzzle.line}
        header={
          <div className="puzzle-meta">
            <span className="badge-soft badge-gold">{puzzle.theme}</span>
            <span className="badge-soft">{puzzle.caps} tosh uriladi</span>
            <span className="tiny muted">
              {puzzle.src.w} — {puzzle.src.b}, {puzzle.src.date}
            </span>
          </div>
        }
      />
    </div>
  );
}

function Endgames({ endgames }: { endgames: EndgameStudy[] }) {
  const [id, setId] = useState(endgames[0]?.id ?? '');
  const study = endgames.find((s) => s.id === id) ?? endgames[0];
  const view = useMemo(() => (study ? positionsOf(study.line.split(/\s+/).filter(Boolean), study.fen) : { fens: [START_FEN], moves: [] }), [study]);
  const [ply, setPly] = useState(0);
  useEffect(() => setPly(0), [study?.id]);

  if (!study) return <p className="muted">Endshpillar topilmadi.</p>;
  const index = Math.min(ply, view.fens.length - 1);

  return (
    <div className="library">
      <div className="card library-side">
        <h3>Endshpillar</h3>
        <div className="list">
          {endgames.map((s) => (
            <button key={s.id} className={`item ${s.id === study.id ? 'active' : ''}`} onClick={() => setId(s.id)}>
              <span className="title">{s.title}</span>
              <span className="sub">
                {s.pieces} tosh · {s.line.split(' ').length} yurish
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="library-main">
        <div className="grid-2">
          <Board fen={view.fens[index]} interactive={false} lastMove={toMove(view, index)} />
          <div className="card">
            <h3>{study.title}</h3>
            <p className="small" style={{ lineHeight: 1.6 }}>
              {study.note}
            </p>
            <div className="row" style={{ margin: '2px 0 10px' }}>
              <span className="badge-soft badge-teal">baho {(study.score / 100).toFixed(1)}</span>
              <span className="badge-soft">{study.pieces} tosh</span>
            </div>
            <div className="progress-badge">
              <span>Yechim yo‘li</span>
              <span className="badge-soft">
                {index} / {view.moves.length}
              </span>
            </div>
            <div className="progress-line" style={{ margin: '6px 0 10px' }}>
              <i style={{ width: `${view.moves.length ? (index / view.moves.length) * 100 : 0}%` }} />
            </div>
            <p className="tiny muted" style={{ wordBreak: 'break-word' }}>
              Dvigatel tavsiya qilgan yo‘l: {study.line}
            </p>
            <div className="row">
              <button className="btn" onClick={() => setPly(0)}>
                ⏮
              </button>
              <button className="btn" onClick={() => setPly(Math.max(0, index - 1))}>
                ‹
              </button>
              <button className="btn" onClick={() => setPly(Math.min(view.moves.length, index + 1))}>
                ›
              </button>
              <button className="btn" onClick={() => setPly(view.moves.length)}>
                ⏭
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
