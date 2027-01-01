import { useMemo, useRef, useState } from 'react';
import { Board } from './Board';
import { replayGame, splitGames } from '../engine/pdn';
import { START_FEN, applyMove, moveNotation, parseFen, parseMove, toFen } from '../engine/rules';
import type { ArchiveGame, Lesson, Meta, Puzzle } from '../lib/types';

const STORE = 'shashki.imported.v1';

interface ImportedData {
  lessons: Lesson[];
  puzzles: Puzzle[];
  fileName: string;
  at: string;
}

function loadImported(): ImportedData | null {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? 'null');
  } catch {
    return null;
  }
}

interface Props {
  meta: Meta;
  games: ArchiveGame[];
}

export function Import({ meta, games }: Props) {
  const [data, setData] = useState<ImportedData | null>(() => loadImported());
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  const [archiveIndex, setArchiveIndex] = useState(0);
  const [ply, setPly] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const archiveGame = games[archiveIndex];

  const archiveView = useMemo(() => buildView(archiveGame?.m ?? [], START_FEN), [archiveGame]);
  const lesson = data?.lessons[selected];
  const lessonView = useMemo(() => buildView(lesson?.moves ?? [], lesson?.startFen || START_FEN), [lesson]);

  const handleFile = async (file: File) => {
    setError(null);
    try {
      const text = await file.text();
      const parsed = splitGames(text);
      const lessons: Lesson[] = [];
      const puzzles: Puzzle[] = [];
      let invalid = 0;

      for (const game of parsed) {
        const result = replayGame(game);
        if (!result.ok) {
          invalid++;
          continue;
        }
        const moves = result.moves.map(moveNotation);
        const startFen = game.tags.FEN || START_FEN;
        if (lessons.length < 25) {
          lessons.push({
            id: `imp-${lessons.length}`,
            white: game.tags.White ?? '?',
            black: game.tags.Black ?? '?',
            date: game.tags.Date ?? '',
            event: game.tags.Event ?? 'Yuklangan baza',
            moves,
            startFen,
          });
        }
        // every real multi-capture becomes a training puzzle
        let pos = parseFen(startFen);
        for (let i = 0; i < result.moves.length; i++) {
          const move = result.moves[i];
          if (move.caps.length >= 2 && puzzles.length < 400) {
            puzzles.push({
              id: `imp-${puzzles.length}`,
              fen: toFen(pos),
              best: moveNotation(move),
              line: [moveNotation(move)],
              level: move.caps.length >= 3 ? 3 : 2,
              theme: 'Yuklangan baza',
              score: move.caps.length * 100,
              ply: i,
              caps: move.caps.length,
              src: {
                w: game.tags.White ?? '?',
                b: game.tags.Black ?? '?',
                elo: Number(game.tags.WhiteElo ?? 0) || 0,
                date: game.tags.Date ?? '',
                event: game.tags.Event ?? '',
                site: game.tags.Site ?? '',
              },
            });
          }
          pos = applyMove(pos, move);
        }
      }

      const payload: ImportedData = {
        lessons,
        puzzles,
        fileName: file.name,
        at: new Date().toISOString(),
      };
      if (!lessons.length) {
        setError(`${invalid} partiya tekshirildi, ammo yaroqli yozuv topilmadi.`);
        return;
      }
      try {
        localStorage.setItem(STORE, JSON.stringify(payload));
      } catch {
        /* quota */
      }
      setData(payload);
      setSelected(0);
    } catch (e) {
      setError(`Faylni o‘qishda xatolik: ${String(e)}`);
    }
  };

  return (
    <div className={`import${data ? ' has-data' : ''}`}>
      <div className="card import-upload" style={{ marginBottom: 16 }}>
        <div className="import-upload-row">
          <h3>Yangi PDN kitob/baza yuklash</h3>
          <p
            className="small muted import-upload-desc"
            title=".pdn faylni tanlang — dastur har bir yurishni rus shashkasi qoidalari bo‘yicha tekshiradi, partiyalarni darslarga, ko‘p toshli zarbalarni esa masalalarga aylantiradi."
          >
            .pdn faylni tanlang — dastur har bir yurishni rus shashkasi qoidalari bo‘yicha tekshiradi, partiyalarni
            darslarga, ko‘p toshli zarbalarni esa masalalarga aylantiradi.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => inputRef.current?.click()}
          >
            PDN yuklash
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".pdn,.txt,text/plain"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFile(file);
              if (inputRef.current) inputRef.current.value = '';
            }}
          />
        </div>
        {error ? <div className="feedback bad" style={{ marginTop: 12 }}>{error}</div> : null}
        {data ? (
          <div className="kv" style={{ marginTop: 14 }}>
            <div>
              <b>{data.lessons.length}</b>
              <span>yangi dars</span>
            </div>
            <div>
              <b>{data.puzzles.length}</b>
              <span>yangi masala</span>
            </div>
            <div>
              <b>{data.fileName}</b>
              <span>manba fayl</span>
            </div>
            <div>
              <b>{new Date(data.at).toLocaleDateString()}</b>
              <span>yuklangan sana</span>
            </div>
          </div>
        ) : null}
      </div>

      {data && lesson ? (
        <div className="card import-lessons" style={{ marginBottom: 16 }}>
          <div className="spread">
            <h3 style={{ margin: 0 }}>Yuklangan darslar</h3>
            <span className="chip">{data.lessons.length} ta</span>
          </div>
          <div className="library" style={{ marginTop: 12 }}>
            <div className="list">
              {data.lessons.map((l, i) => (
                <button
                  key={l.id}
                  className={`item ${i === selected ? 'active' : ''}`}
                  title={lessonTitle(l, i)}
                  onClick={() => {
                    setSelected(i);
                    setPly(0);
                  }}
                >
                  <span className="title">{lessonTitle(l, i)}</span>
                  <span className="sub">
                    {l.date} · {l.moves.length} yarim yurish
                  </span>
                </button>
              ))}
            </div>
            <div>
              <Board fen={lessonView.fens[Math.min(ply, lessonView.fens.length - 1)]} interactive={false} />
              <div className="row" style={{ marginTop: 12 }}>
                <button className="btn" onClick={() => setPly(Math.max(0, ply - 1))}>
                  ‹
                </button>
                <button className="btn" onClick={() => setPly(Math.min(lessonView.moves.length, ply + 1))}>
                  ›
                </button>
                <span className="small muted">
                  {lessonTitle(lesson, selected)}
                  {lesson.event && lesson.event !== lessonTitle(lesson, selected) ? ` · ${lesson.event}` : ''}
                </span>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <div className="card">
        <div className="spread">
          <h3 style={{ margin: 0 }}>O‘rnatilgan baza</h3>
          <span className="chip" title={meta.source} aria-label={`Manba: ${meta.source}`}>ⓘ</span>
        </div>
        <div className="kv" style={{ marginTop: 12 }}>
          <div>
            <b>{meta.games.toLocaleString()}</b>
            <span>real partiya</span>
          </div>
          <div>
            <b>{meta.positions.toLocaleString()}</b>
            <span>pozitsiya</span>
          </div>
          <div>
            <b>{meta.puzzles.toLocaleString()}</b>
            <span>tekshirilgan masala</span>
          </div>
          <div>
            <b>{meta.openings}</b>
            <span>klassik debyut</span>
          </div>
          <div>
            <b>{meta.players.toLocaleString()}</b>
            <span>o‘yinchi</span>
          </div>
        </div>

        {archiveGame ? (
          <div style={{ marginTop: 18 }}>
            <div className="spread">
              <h3 style={{ margin: 0 }}>Partiyalar arxivi</h3>
              <select value={archiveIndex} onChange={(e) => { setArchiveIndex(Number(e.target.value)); setPly(0); }}>
                {games.map((g, i) => (
                  <option key={g.id + i} value={i}>
                    {g.w && g.b && g.w !== '?' && g.b !== '?'
                      ? `${g.w} — ${g.b}`
                      : g.e || `Partiya #${i + 1}`}{' '}
                    ({g.d})
                  </option>
                ))}
              </select>
            </div>
            <div className="game-viewer" style={{ marginTop: 12 }}>
              <Board fen={archiveView.fens[Math.min(ply, archiveView.fens.length - 1)]} interactive={false} lastMove={archiveView.moves[Math.min(ply, archiveView.moves.length) - 1] ?? null} />
              <div>
                <div className="small muted">
                  {archiveGame.e} · {archiveGame.s} · natija {archiveGame.r}
                </div>
                <div className="row" style={{ marginTop: 10 }}>
                  <button className="btn" onClick={() => setPly(0)}>⏮</button>
                  <button className="btn" onClick={() => setPly(Math.max(0, ply - 1))}>‹</button>
                  <button className="btn" onClick={() => setPly(Math.min(archiveView.moves.length, ply + 1))}>›</button>
                  <button className="btn" onClick={() => setPly(archiveView.moves.length)}>⏭</button>
                </div>
                <p className="small muted" style={{ marginTop: 12, lineHeight: 1.6 }}>
                  Bu arxivdagi har bir partiya PDN fayldan o‘qilgan va dvigatel bilan qayta o‘ynab tekshirilgan —
                  noto‘g‘ri yozuv bazaga kirmaydi.
                </p>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function lessonTitle(lesson: Lesson, index: number): string {
  return lesson.white && lesson.black && lesson.white !== '?' && lesson.black !== '?'
    ? `${lesson.white} — ${lesson.black}`
    : lesson.event || `Dars #${index + 1}`;
}

function buildView(moves: string[], startFen: string) {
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
  return { fens, moves: applied };
}
