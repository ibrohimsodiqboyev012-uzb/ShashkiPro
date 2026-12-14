import { useCallback, useEffect, useMemo, useState } from 'react';
import { PuzzleRunner } from './PuzzleRunner';
import { REWARD, earnCoins } from '../lib/account';
import { touchStreak } from '../lib/streak';

interface Puzzle {
  id: string;
  fen: string;
  best: string;
  line: string[];
  level: number;
  theme: string;
  score: number;
  ply: number;
  caps: number;
  src: { w: string; b: string; elo: number; date: string; event: string; site: string };
}

const LEVELS = [
  { id: 1, name: 'Oson', hint: 'Boshlovchilar uchun' },
  { id: 2, name: "O'rta", hint: 'Havaskorlar uchun' },
  { id: 3, name: 'Qiyin', hint: 'Klub darajasi' },
  { id: 4, name: 'Grossmeyster', hint: 'Eng o‘tkir zarbalar' },
];

const STORE = 'shashki.solved.v1';

function loadSolved(): Record<string, string[]> {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '{}');
  } catch {
    return {};
  }
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function Puzzles({ counts }: { counts: number[] }) {
  const [level, setLevel] = useState(1);
  const [pool, setPool] = useState<Puzzle[]>([]);
  const [idx, setIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [solved, setSolved] = useState<Record<string, string[]>>(() => loadSolved());

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch(`${import.meta.env.BASE_URL}data/puzzles-${level}.json`)
      .then((r) => r.json())
      .then((data: Puzzle[]) => {
        if (cancelled) return;
        setPool(shuffle(data));
        setIdx(0);
        setLoading(false);
      })
      .catch(() => setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [level]);

  const solvedIds = solved[String(level)] ?? [];
  const puzzle = pool[idx];

  const markSolved = useCallback(
    (id: string) => {
      setSolved((prev) => {
        const list = prev[String(level)] ?? [];
        if (list.includes(id)) return prev;
        const next = { ...prev, [String(level)]: [...list, id] };
        try {
          localStorage.setItem(STORE, JSON.stringify(next));
        } catch {
          /* storage may be unavailable */
        }
        earnCoins(REWARD.puzzle);
        touchStreak();
        return next;
      });
    },
    [level],
  );

  const progress = useMemo(() => {
    const total = counts[level - 1] || pool.length || 1;
    return Math.min(100, Math.round((solvedIds.length / total) * 100));
  }, [counts, level, solvedIds.length, pool.length]);

  const totalAll = useMemo(() => counts.reduce((sum, n) => sum + n, 0), [counts]);

  const nextPuzzle = useCallback(() => setIdx((i) => Math.min(pool.length - 1, i + 1)), [pool.length]);
  const randomPuzzle = useCallback(() => {
    if (pool.length < 2) return;
    setIdx((i) => {
      let next = i;
      while (next === i) next = Math.floor(Math.random() * pool.length);
      return next;
    });
  }, [pool.length]);

  return (
    <div className="puzzle-wrap">
      <div className="board-col">
        {loading || !puzzle ? (
          <div className="card">
            <p className="muted">Masalalar yuklanmoqda…</p>
          </div>
        ) : (
          <PuzzleRunner
            key={puzzle.id + level}
            fen={puzzle.fen}
            line={puzzle.line}
            onSolved={() => markSolved(puzzle.id)}
            header={
              <div className="spread">
                <div className="puzzle-meta">
                  <span className="badge-soft badge-gold">{LEVELS[puzzle.level - 1]?.name ?? 'Masala'}</span>
                  <span className="badge-soft">{puzzle.theme}</span>
                  <span className="badge-soft badge-teal">
                    {puzzle.score >= 5000 ? 'To‘liq yutish' : `+${(puzzle.score / 100).toFixed(1)}`}
                  </span>
                  <span className="badge-soft">{puzzle.caps} tosh uriladi</span>
                  {puzzle.line.length > 3 ? (
                    <span className="badge-soft badge-gold">{Math.ceil(puzzle.line.length / 2)} yurishli davom</span>
                  ) : null}
                </div>
                <span className="tiny muted">#{idx + 1} / {pool.length}</span>
              </div>
            }
            footer={
              <div className="card" style={{ padding: 14 }}>
                <div className="spread small muted">
                  <span>
                    Manba: {puzzle.src.w} — {puzzle.src.b} ({puzzle.src.date})
                  </span>
                  <span>{puzzle.src.event}</span>
                </div>
              </div>
            }
          />
        )}

        <div className="puzzle-actions">
          <div className="difficulty puzzle-total">
            {LEVELS.map((l) => (
              <button key={l.id} className={level === l.id ? 'active' : ''} onClick={() => setLevel(l.id)}>
                {l.name} <b>{(counts[l.id - 1] ?? 0).toLocaleString()}</b>
              </button>
            ))}
          </div>
          <button className="btn btn-primary" onClick={nextPuzzle} disabled={!pool.length}>
            Keyingi masala
          </button>
          <button className="btn" onClick={randomPuzzle} disabled={pool.length < 2}>
            Tasodifiy masala
          </button>
          <span className="tiny muted puzzle-total">
            Jami {(totalAll || 0).toLocaleString()} masala · #{idx + 1} / {pool.length}
          </span>
        </div>
      </div>

      <div className="side">
        <div className="card">
          <h3>Qiyinlik darajasi</h3>
          <div className="tiny muted" style={{ marginTop: -4, marginBottom: 10 }}>
            Jami {(totalAll || 0).toLocaleString()} masala
          </div>
          <div className="difficulty">
            {LEVELS.map((l) => {
              const done = (solved[String(l.id)] ?? []).length;
              const total = counts[l.id - 1] || 1;
              const pct = Math.min(100, Math.round((done / total) * 100));
              return (
                <button key={l.id} className={level === l.id ? 'active' : ''} onClick={() => setLevel(l.id)}>
                  <span>
                    {l.name} <b>{(counts[l.id - 1] ?? 0).toLocaleString()}</b>
                  </span>
                  <i style={{ width: `${pct}%` }} />
                </button>
              );
            })}
          </div>
          <div className="small muted" style={{ marginTop: 10 }}>
            {LEVELS[level - 1].hint}
          </div>
        </div>

        <div className="card">
          <div className="progress-badge">
            <span>O‘zlashtirilgan</span>
            <span className="badge-soft badge-teal">
              {solvedIds.length.toLocaleString()} / {(counts[level - 1] ?? 0).toLocaleString()} · {progress}%
            </span>
          </div>
          <div className="progress-line" style={{ marginTop: 8 }}>
            <i style={{ width: `${progress}%` }} />
          </div>
          <div className="row" style={{ marginTop: 14 }}>
            <button className="btn btn-primary" onClick={nextPuzzle}>
              Keyingi masala
            </button>
            <button className="btn" onClick={randomPuzzle}>
              Tasodifiy masala
            </button>
          </div>
          <p className="tiny muted" style={{ marginBottom: 0, marginTop: 12 }}>
            Masalalar lidraughts.org ochiq partiyalaridan va 64.damki.net kompozitsiyalaridan olingan.
Yechim bir necha yurishdan iborat va faqat bitta to‘g‘ri boshlanishi bor.
          </p>
        </div>

        <div className="card">
          <h3>Masala haqida</h3>
          <p className="small muted" style={{ marginTop: 0, lineHeight: 1.6 }}>
            Masala tinch yurish bilan boshlanadi: birinchi yurishingiz hech qanday tosh urmaydi. Raqib
            majburan urishga o‘tadi, keyin siz zarb bilan javob berasiz. Davom dvigatel bilan tekshirilgan
            va faqat bitta to‘g‘ri boshlanishi bor; boshqa yurishlar noto‘g‘ri hisoblanadi.
          </p>
          {puzzle ? (
            <div className="kv" style={{ marginTop: 10 }}>
              <div>
                <b>{puzzle.ply}</b>
                <span>partiyadagi yurish</span>
              </div>
              <div>
                <b>{puzzle.src.elo || '—'}</b>
                <span>raqib reytingi</span>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
