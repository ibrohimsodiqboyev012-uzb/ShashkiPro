import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Board } from './Board';
import { clockText } from '../lib/pvp';
import {
  REACTIONS,
  fetchLive,
  sendReaction,
  watchGame,
  type TvGame,
  type TvReaction,
  type TvWatchRoom,
} from '../lib/tv';
import type { Move } from '../engine/rules';

const LIST_MS = 15000;
const POLL_MS = 1500;
const FLY_MS = 2600;

interface Fly {
  key: number;
  emoji: string;
  left: number;
}

const RESULT_TEXT: Record<string, string> = {
  white: 'Oq yutdi',
  black: 'Qora yutdi',
  draw: 'Durrang',
};

/** Shashka TV: jonli partiyalar ro'yxati va tomosha rejimi. */
export function Tv({ onGoPvp }: { onGoPvp?: () => void } = {}) {
  const [games, setGames] = useState<TvGame[] | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(false);
    try {
      const res = await fetchLive();
      if (res === null) {
        setError(true);
        setGames(null);
      } else {
        setGames(res);
      }
    } catch {
      setError(true);
      setGames(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), LIST_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  if (openId) {
    return (
      <Watch
        roomId={openId}
        onBack={() => {
          setOpenId(null);
          void refresh();
        }}
      />
    );
  }

  return (
    <div className="tv-wrap">
      <div className="card tv-hero">
        <h3>
          <span className="tv-dot" aria-hidden="true" /> Jonli o‘yinlar
        </h3>
        <p className="small muted" style={{ margin: '6px 0 0' }}>
          Eng kuchli o‘yinchilarning davom etayotgan partiyalari. Partiyani bossangiz, taxtani real vaqtda
          ko‘rasiz. Pastdagi 🔥 👏 😱 😂 tugmalari bilan emotsiya yuboring.
        </p>
      </div>

      <div className="card">
        <div className="spread" style={{ marginBottom: 8 }}>
          <h3 style={{ margin: 0 }}>🔴 Hozir o‘ynalmoqda</h3>
          <span className="chip">{games ? `${games.length} ta` : '…'}</span>
        </div>

        {loading ? (
          <>
            <div className="loader" aria-hidden="true" />
            <p className="small muted" style={{ margin: 0 }}>
              Ro‘yxat yuklanmoqda…
            </p>
          </>
        ) : error ? (
          <>
            <p className="small muted" style={{ margin: 0 }}>
              Jonli o‘yinlar ro‘yxatini yuklab bo‘lmadi. Internet aloqasini tekshirib, qayta urinib ko‘ring.
            </p>
            <button className="btn btn-primary" style={{ marginTop: 10 }} onClick={() => void refresh()}>
              Qayta urinish
            </button>
          </>
        ) : games && games.length === 0 ? (
          <>
            <p className="small muted" style={{ margin: 0 }}>
              Hozir jonli partiya yo‘q. PVP bo‘limida «Tez o‘yin» boshlang — ommaviy partiya shu yerda
              avtomatik ko‘rinadi.
            </p>
            {onGoPvp ? (
              <button className="btn btn-primary" style={{ marginTop: 10 }} onClick={onGoPvp}>
                Tez o‘yin
              </button>
            ) : null}
          </>
        ) : (
          <div className="tv-list">
            {(games ?? []).map((game) => (
              <button key={game.id} className="tv-row" onClick={() => setOpenId(game.id)}>
                <span className="tv-row-main">
                  <b>
                    {game.white} <span className="tiny muted">({game.whiteElo})</span> vs {game.black}{' '}
                    <span className="tiny muted">({game.blackElo})</span>
                  </b>
                  <span className="tiny muted">
                    {game.minutes}+{game.inc} · {game.moveCount} yurish · {game.viewers} tomoshabin
                  </span>
                </span>
                <span className="tv-watch-btn">▶ Tomosha</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Watch({ roomId, onBack }: { roomId: string; onBack: () => void }) {
  const [room, setRoom] = useState<TvWatchRoom | null>(null);
  const [viewers, setViewers] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [flies, setFlies] = useState<Fly[]>([]);
  const [now, setNow] = useState(Date.now());
  const [offset, setOffset] = useState(0);
  const since = useRef(0);
  const flyKey = useRef(0);
  const timers = useRef<number[]>([]);
  const done = useRef(false);

  const spawn = useCallback((list: TvReaction[]) => {
    if (!list.length) return;
    const added: Fly[] = list.map((reaction) => ({
      key: (flyKey.current += 1),
      emoji: reaction.emoji,
      left: 12 + Math.random() * 68,
    }));
    setFlies((prev) => [...prev.slice(-24), ...added]);
    for (const fly of added) {
      const timer = window.setTimeout(() => {
        setFlies((prev) => prev.filter((item) => item.key !== fly.key));
      }, FLY_MS);
      timers.current.push(timer);
    }
  }, []);

  useEffect(() => {
    return () => {
      for (const timer of timers.current) window.clearTimeout(timer);
      timers.current = [];
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const pull = async () => {
      if (done.current) return;
      const res = await watchGame(roomId, since.current);
      if (cancelled) return;
      if (!res) {
        setError('Partiya topilmadi yoki allaqachon tugagan.');
        done.current = true;
        return;
      }
      setError(null);
      setRoom(res.room);
      setViewers(res.viewers);
      setOffset(res.room.serverNow - Date.now());
      if (res.room.status === 'finished') done.current = true;
      if (res.reactions.length) {
        since.current = Math.max(since.current, ...res.reactions.map((reaction) => reaction.at));
        spawn(res.reactions);
      }
    };
    void pull();
    const timer = window.setInterval(() => void pull(), POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [roomId, spawn]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, []);

  const lastMove = useMemo<Move | null>(() => {
    const raw = room?.lastMove;
    if (!raw) return null;
    return {
      from: raw.from,
      to: raw.to,
      path: raw.path.length >= 2 ? raw.path : [raw.from, raw.to],
      caps: raw.captured,
      promoted: false,
    };
  }, [room?.lastMove]);

  const react = (emoji: string) => {
    spawn([{ emoji, at: Date.now() }]);
    void sendReaction(roomId, emoji);
  };

  const running = room?.status === 'playing';
  const turnAt = room ? Date.parse(room.turnAt) : 0;
  const drift = running && Number.isFinite(turnAt) ? Math.max(0, now + offset - turnAt) : 0;
  const whiteLeft = (room?.whiteLeft ?? 0) - (running && room?.turn === 'white' ? drift : 0);
  const blackLeft = (room?.blackLeft ?? 0) - (running && room?.turn === 'black' ? drift : 0);

  return (
    <div className="tv-watch">
      <div className="tv-bar">
        <button className="btn btn-mini" onClick={onBack}>
          ← Jonli o‘yinlar
        </button>
        <span className="chip">
          <span className="tv-dot" aria-hidden="true" /> {viewers} tomoshabin
        </span>
        <span className="chip">Xona {roomId}</span>
      </div>

      {error ? (
        <div className="card" style={{ textAlign: 'center' }}>
          <p className="small muted" style={{ marginTop: 0 }}>
            {error}
          </p>
          <button className="btn btn-primary" onClick={onBack}>
            Ro‘yxatga qaytish
          </button>
        </div>
      ) : !room ? (
        <div className="card">
          <div className="loader" aria-hidden="true" />
          <p className="muted">Partiya yuklanmoqda…</p>
        </div>
      ) : (
        <>
          <div className="board-col">
            <div className={`pvp-player ${running && room.turn === 'white' ? 'active' : ''}`}>
              <span>
                {room.white}
                <span className="tiny muted"> · ELO {room.whiteElo}</span>
              </span>
              <b className="pvp-clock">{clockText(whiteLeft)}</b>
            </div>

            <div className="tv-board-wrap">
              <Board fen={room.fen} lastMove={lastMove} interactive={false} />
              <div className="tv-flies" aria-hidden="true">
                {flies.map((fly) => (
                  <span key={fly.key} className="tv-fly" style={{ left: `${fly.left}%` }}>
                    {fly.emoji}
                  </span>
                ))}
              </div>
            </div>

            <div className={`pvp-player ${running && room.turn === 'black' ? 'active' : ''}`}>
              <span>
                {room.black}
                <span className="tiny muted"> · ELO {room.blackElo}</span>
              </span>
              <b className="pvp-clock">{clockText(blackLeft)}</b>
            </div>
          </div>

          <div className="card tv-status">
            {room.status === 'playing' ? (
              <span className="small">
                {room.turn === 'white' ? 'Oq' : 'Qora'} yurishi · {room.moveCount} yurish ·{' '}
                {room.minutes}+{room.inc}
              </span>
            ) : (
              <span className="small">
                Partiya tugadi: <b>{room.result ? RESULT_TEXT[room.result] ?? room.result : 'natija yo‘q'}</b>
              </span>
            )}
          </div>

          <div className="tv-reactions">
            {REACTIONS.map((emoji) => (
              <button key={emoji} className="tv-react" onClick={() => react(emoji)} aria-label={`${emoji} reaksiya`}>
                {emoji}
              </button>
            ))}
          </div>
          <p className="tiny muted" style={{ textAlign: 'center', margin: 0 }}>
            Reaksiyangiz taxta ustida uchib chiqadi va boshqa tomoshabinlarga ham ko‘rinadi.
          </p>
        </>
      )}
    </div>
  );
}
