import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Board } from './Board';
import { setElo, useAccount } from '../lib/account';
import { touchStreak } from '../lib/streak';
import { playClick, setSoundOn, soundOn } from '../lib/sound';
import {
  CONTROLS,
  KIND_UZ,
  acceptDraw,
  clockText,
  createRoom,
  declineDraw,
  fetchRating,
  joinRoom,
  leaveRoom,
  offerDraw,
  quickMatch,
  resignRoom,
  roomState,
  sendMove,
  type PvpRoom,
  type TimeControl,
} from '../lib/pvp';
import { applyMove, parseFen, toFen, isKingPiece, type Move } from '../engine/rules';

const POLL_MS = 800;

/** Vaqt tugagach qaysi tomon yutganini yozadi. */
function resultText(room: PvpRoom): string {
  if (room.status !== 'finished') return '';
  if (room.result === 'draw') {
    const map: Record<string, string> = {
      draw: 'kelishuv',
      repetition: 'Pozitsiya 3 marta takrorlandi',
      fifteen: '15 yurish qoidasi bo‘yicha durrang',
      endgame: 'Endshpil qoidasi bo‘yicha durrang',
      auto: 'Avtomatik durrang',
    };
    return `Durrang — ${map[room.resultReason ?? 'draw'] ?? 'kelishuv'}.`;
  }
  if (!room.result) return 'O‘yin tugadi.';
  const winner = room.result === 'white' ? room.white ?? 'Oq' : room.black ?? 'Qora';
  if (room.you && room.result === room.you) return `Siz yutdingiz (${winner}).`;
  return `${winner} yutdi.`;
}

interface Props {
  /** Bot havolasidan kelgan xona kodi (guruhdagi /play jangi). */
  initialRoom?: string | null;
  /** «Partiyani tahlil qilish»: tezkor tahlil oynasi. */
  onQuickReview: (id: string) => void;
  /** Tarix ro‘yxatini ochadi. */
  onHistory: () => void;
}

export function Pvp({ initialRoom, onQuickReview, onHistory }: Props) {
  const wallet = useAccount();
  const [room, setRoom] = useState<PvpRoom | null>(null);
  const [now, setNow] = useState(Date.now());
  const [submitting, setSubmitting] = useState(false);
  const [drawNote, setDrawNote] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [minutes, setMinutes] = useState('5');
  const [inc, setInc] = useState('3');
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [variant, setVariant] = useState<'standard' | 'idf'>('standard');
  const [searchLabel, setSearchLabel] = useState<string | null>(null);
  const [sound, setSound] = useState<boolean>(() => soundOn());
  const sending = useRef(false);
  const pulling = useRef(false);
  const versionRef = useRef(0);
  const pendingRef = useRef(false);
  const preVersionRef = useRef(0);
  const serverOffsetRef = useRef(0);

  const apply = useCallback((next: PvpRoom) => {
    // Eski (kechikkan) javob yangi holat ustiga yozilmasin.
    if (next.moveVersion < versionRef.current) return;
    if (pendingRef.current && next.moveVersion <= preVersionRef.current) return;
    versionRef.current = next.moveVersion;
    pendingRef.current = false;
    const offset = Number(next.serverNow ?? Date.now()) - Date.now();
    serverOffsetRef.current = offset;
    // Reyting serverda saqlanadi: lokal nusxani shu yerda tenglashtiramiz.
    if (Number.isFinite(next.yourElo)) setElo(next.yourElo);
    setRoom(next);
  }, []);

  // Lobbyda serverdagi reyting ko'rinsin.
  useEffect(() => {
    void fetchRating().then((elo) => {
      if (elo !== null) setElo(elo);
    });
  }, []);

  // Bot havolasi yoki Arena bilan kelgan xonaga avtomatik kirish (har kod uchun bir marta).
  const autoJoined = useRef<string | null>(null);
  useEffect(() => {
    if (!initialRoom || autoJoined.current === initialRoom) return;
    autoJoined.current = initialRoom;
    void (async () => {
      setBusy(true);
      const res = await joinRoom(initialRoom, wallet.name);
      setBusy(false);
      if (res.ok && res.room) apply(res.room);
      else setNote(res.message ?? 'Xonaga qo‘shilib bo‘lmadi.');
    })();
  }, [initialRoom, apply, wallet.name]);

  // Soatni ko'rsatish uchun mayda qadam.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  // Xona holatini so'rab turamiz. So'rovlar ustma-ust tushmasin (pulling ref).
  // Tab yashirin bo'lsa ham ko'rinadigan paytda darhol yangilaymiz.
  useEffect(() => {
    if (!room) return;
    if (room.status === 'finished') return;
    const id = room.id;
    let cancelled = false;

    const pull = async () => {
      if (pulling.current) return;
      pulling.current = true;
      try {
        const res = await roomState(id);
        if (cancelled) return;
        if (res.ok && res.room) apply(res.room);
        else if (!res.ok && res.message) setNote(res.message);
      } finally {
        pulling.current = false;
      }
    };

    // Darhol bir marta yangilaymiz.
    void pull();

    const timer = window.setInterval(() => {
      // Tab yashirin bo'lsa ham so'rov yuboramiz, lekin sekinroq emas —
      // aks holda raqib yurishi ko'rinmay "qotgan" bo'lib tuyuladi.
      void pull();
    }, POLL_MS);

    const onVisible = () => {
      if (!document.hidden) void pull();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [room?.id, room?.status, apply]);

  // Kunlik streak: tugagan o'yin shu kunning faolligi hisoblanadi.
  const streakRoom = useRef<string | null>(null);
  useEffect(() => {
    if (!room || room.status !== 'finished') return;
    if (streakRoom.current === room.id) return;
    streakRoom.current = room.id;
    const touched = touchStreak();
    if (touched.coins > 0) {
      setNote(`🔥 Kunlik streak: ${touched.streak} kun · +${touched.coins} tanga`);
    }
  }, [room?.id, room?.status]);

  // Navbat sizga o‘tganda qisqa signal.
  const wasMine = useRef(false);
  useEffect(() => {
    const mine = room?.status === 'playing' && room.you === room.turn;
    if (mine && !wasMine.current) playClick();
    wasMine.current = mine;
  }, [room?.status, room?.you, room?.turn]);

  // O‘yin paytida sahifa orqada skroll bo‘lmasin.
  useEffect(() => {
    if (room?.status !== 'playing') return;
    document.body.classList.add('pvp-locked');
    return () => document.body.classList.remove('pvp-locked');
  }, [room?.status]);

  const toggleSound = () => {
    const next = !sound;
    setSound(next);
    setSoundOn(next);
    if (next) playClick();
  };

  const pos = useMemo(() => (room ? parseFen(room.fen) : null), [room?.fen]);

  const start = async (control: TimeControl, isPrivate = true) => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    const res = await createRoom(control.minutes, control.inc, wallet.name, isPrivate, variant);
    setBusy(false);
    if (res.ok && res.room) apply(res.room);
    else setNote(res.message ?? 'Xona yaratilmadi.');
  };

  const quick = async (control: TimeControl) => {
    if (busy || room) return;
    setBusy(true);
    setNote(null);
    const res = await quickMatch(control.minutes, control.inc, wallet.name, variant);
    setBusy(false);
    if (res.ok && res.room) {
      apply(res.room);
      setSearchLabel(`${KIND_UZ[control.kind]} ${control.label}`);
    } else setNote(res.message ?? 'Raqib topilmadi.');
  };

  const startCustom = () => {
    const m = Math.max(1, Math.min(60, Number(minutes) || 5));
    const i = Math.max(0, Math.min(60, Number(inc) || 0));
    void start({ label: `${m}+${i}`, minutes: m, inc: i, kind: m >= 15 ? 'classic' : m >= 8 ? 'rapid' : m >= 3 ? 'blitz' : 'bullet' }, true);
  };

  const join = async () => {
    const code = joinCode.trim().toUpperCase();
    if (code.length < 4) {
      setNote('Xona kodini yozing.');
      return;
    }
    setBusy(true);
    setNote(null);
    const res = await joinRoom(code, wallet.name);
    setBusy(false);
    if (res.ok && res.room) apply(res.room);
    else setNote(res.message ?? 'Xonaga qo‘shilib bo‘lmadi.');
  };

  const quit = async () => {
    if (!room) return;
    await leaveRoom(room.id);
    setRoom(null);
    setNote(null);
  };

  const cancelSearch = async () => {
    if (!room) return;
    await leaveRoom(room.id);
    setRoom(null);
    setSearchLabel(null);
    setNote(null);
  };

  const onMove = async (move: Move) => {
    if (!room || !pos || sending.current || submitting) return;
    if (room.status !== 'playing' || room.you !== room.turn) return;
    sending.current = true;
    setSubmitting(true);
    const prev = room;
    preVersionRef.current = room.moveVersion;
    const nextFen = toFen(applyMove(pos, move));
    const fromKing = isKingPiece(pos.board[move.from]);
    // Optimistic UI: tosh darhol siljiydi, navbat raqibga o'tadi.
    pendingRef.current = true;
    setRoom({ ...room, fen: nextFen, turn: room.turn === 'white' ? 'black' : 'white' });
    try {
      const res = await sendMove(room.id, nextFen, move, fromKing);
      if (res.ok && res.room) {
        apply(res.room);
      } else {
        // Xatolik: holatni ortga qaytaramiz (rollback).
        pendingRef.current = false;
        setRoom(prev);
        if (res.message) setNote(res.message);
        const fresh = await roomState(room.id);
        if (fresh.ok && fresh.room) apply(fresh.room);
      }
    } catch {
      pendingRef.current = false;
      setRoom(prev);
      setNote('Yurish yuborilmadi. Qayta urinib ko‘ring.');
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  };

  const askDraw = async () => {
    if (!room || submitting) return;
    setDrawNote('Yuborilmoqda…');
    const res = await offerDraw(room.id);
    if (res.ok && res.room) {
      apply(res.room);
      setDrawNote(null);
    } else {
      setDrawNote(res.message ?? 'Taklif yuborilmadi.');
    }
  };

  const answerDraw = async (accept: boolean) => {
    if (!room) return;
    setDrawNote(accept ? 'Qabul qilinmoqda…' : 'Rad etilmoqda…');
    const res = accept ? await acceptDraw(room.id) : await declineDraw(room.id);
    if (res.ok && res.room) apply(res.room);
    setDrawNote(null);
  };

  const copyCode = async () => {
    if (!room) return;
    try {
      await navigator.clipboard.writeText(room.id);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  if (!room) {
    return (
      <div className="pvp-lobby">
        <div className="card pvp-hero">
          <h3>PVP — odam bilan o‘yin</h3>
          <p className="small muted" style={{ margin: '6px 0 0' }}>
            «Tez o‘yin» reytingi yaqin raqibni topadi. Kod bilan do‘stingizni ham chaqirsangiz bo‘ladi.
          </p>
        </div>

        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 style={{ margin: 0 }}>Reyting</h3>
            <span className="chip">ELO {wallet.elo}</span>
          </div>
          <p className="small muted" style={{ margin: '6px 0 0' }}>
            Raqib ELO farqi ±200 dan oshmaydigan xonadan olinadi. Yangi hisob 1000 ELO bilan boshlanadi.
          </p>
          <button className="btn btn-mini" style={{ marginTop: 10 }} onClick={onHistory}>
            📜 O‘yinlar tarixi
          </button>
          {note ? <span className="acct-msg bad">{note}</span> : null}
        </div>

        <div className="card">
          <h3>Tez o‘yin — ELO bo‘yicha raqib</h3>
          <label className="switch" style={{ marginBottom: 10 }}>
            <input type="checkbox" checked={variant === 'idf'} onChange={(e) => setVariant(e.target.checked ? 'idf' : 'standard')} />
            <span>🎲 Jerebyovka (IDF PRO)</span>
          </label>
          <div className="pvp-grid">
            {CONTROLS.map((c) => (
              <button key={c.label} className="pvp-tc" onClick={() => void quick(c)} disabled={busy}>
                <b>{c.label}</b>
                <span className="tiny muted">{KIND_UZ[c.kind]}</span>
              </button>
            ))}
          </div>
          {busy ? <span className="acct-msg muted">Raqib qidirilmoqda…</span> : null}
        </div>

        <div className="card">
          <h3>👥 Do‘st bilan o‘ynash (shaxsiy xona)</h3>
          <div className="row">
            <label className="admin-field">
              <span className="tiny muted">Daqiqa</span>
              <input
                className="acct-input"
                inputMode="numeric"
                value={minutes}
                onChange={(e) => setMinutes(e.target.value.replace(/\D/g, ''))}
              />
            </label>
            <label className="admin-field">
              <span className="tiny muted">Qo‘shimcha, sek</span>
              <input
                className="acct-input"
                inputMode="numeric"
                value={inc}
                onChange={(e) => setInc(e.target.value.replace(/\D/g, ''))}
              />
            </label>
          </div>
          <button className="btn btn-primary" onClick={startCustom} disabled={busy} style={{ width: '100%', marginTop: 8 }}>
            Xona yaratish: {minutes || 5}+{inc || 0}
          </button>
          <div className="row" style={{ marginTop: 10 }}>
            <input
              className="acct-input"
              placeholder="XONA KODI"
              value={joinCode}
              maxLength={8}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void join();
              }}
            />
            <button className="btn" onClick={() => void join()} disabled={busy}>
              Kirish
            </button>
          </div>
        </div>

      </div>
    );
  }

  if (room && !room.isPrivate && room.status === 'waiting') {
    return (
      <div className="pvp-lobby">
        <div className="card" style={{ textAlign: 'center' }}>
          <h3>🔍 Raqib qidirilmoqda... ({searchLabel ?? `${room.minutes}+${room.inc}`})</h3>
          <p className="small muted">Ikkala qurilma bir xil rejimni bossa, o‘yin avtomatik boshlanadi.</p>
          <button className="btn" style={{ marginTop: 12 }} onClick={() => void cancelSearch()}>
            Bekor qilish
          </button>
          {note ? <span className="acct-msg bad">{note}</span> : null}
        </div>
      </div>
    );
  }

  const running = room.status === 'playing';
  const turnAtMs = Date.parse(room.turnAt);
  const drift = running && Number.isFinite(turnAtMs) ? Math.max(0, now + serverOffsetRef.current - turnAtMs) : 0;
  const whiteLeft = room.whiteLeft - (running && room.turn === 'white' ? drift : 0);
  const blackLeft = room.blackLeft - (running && room.turn === 'black' ? drift : 0);
  const myTurn = running && room.you === room.turn && !submitting;

  const topLeft = room.you === 'black' ? whiteLeft : blackLeft;
  const topName = room.you === 'black' ? room.white : room.black;
  const topElo = room.you === 'black' ? room.whiteElo : room.blackElo;
  const bottomLeft = room.you === 'black' ? blackLeft : whiteLeft;
  const bottomName = room.you === 'black' ? room.black : room.white;
  const bottomElo = room.you === 'black' ? room.blackElo : room.whiteElo;
  const topActive = running && ((room.you === 'black' && room.turn === 'white') || (room.you !== 'black' && room.turn === 'black'));
  const bottomActive = running && !topActive;

  // Durranggacha qolgan yurishlar — kichik ekranda ogohlantirish uchun.
  const liveTotal = room.totalPieces ?? 0;
  const liveRemaining = Math.min(
    30 - (room.quietPlies ?? 0),
    liveTotal <= 3 ? 10 - (room.nocapPlies ?? 0) : Infinity,
  );
  const liveNote =
    drawNote ?? (liveRemaining > 0 && liveRemaining <= 5 ? `⏳ Durranggacha: ${liveRemaining} yurish qoldi` : null);

  /** O‘yin paytida: bitta ekran — kompakt panel, katta taxta, pastki tugmalar. */
  if (room.status === 'playing') {
    return (
      <div className="pvp-live">
        {room.drawOffer === 'them' ? (
          <div className="pvp-live-banner">
            <b>Raqibingiz durrang taklif qildi. Qabul qilasizmi?</b>
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn btn-primary btn-mini" onClick={() => void answerDraw(true)}>
                ✅ Qabul qilish
              </button>
              <button className="btn btn-mini" onClick={() => void answerDraw(false)}>
                ❌ Rad etish
              </button>
            </div>
          </div>
        ) : null}

        <header className="pvp-live-top">
          <div className={`pl ${topActive ? 'on' : ''}`}>
            <span className="pl-name">{topName ?? 'Kutilmoqda…'}</span>
            <b className="pl-clock">{clockText(topLeft)}</b>
          </div>
          <div className={`pl ${bottomActive ? 'on' : ''}`}>
            <span className="pl-name">{bottomName ?? 'Siz'}</span>
            <b className="pl-clock">{clockText(bottomLeft)}</b>
          </div>
        </header>

        <div className="pvp-live-board">
          <Board
            fen={room.fen}
            onMove={myTurn ? (m) => void onMove(m) : undefined}
            flipped={room.you === 'black'}
            interactive={myTurn}
          />
        </div>

        <footer className="pvp-live-foot">
          <button onClick={() => void quit()} title="Xonadan chiqish">
            ⬅️ Orqaga
          </button>
          <button
            onClick={() => void askDraw()}
            disabled={room.drawOffer !== null || submitting}
            title="Durrang taklif qilish"
          >
            {room.drawOffer === 'you' ? '⏳ Taklif' : '🤝 Durang'}
          </button>
          <button
            className="danger"
            onClick={() => void resignRoom(room.id).then((r) => r.room && apply(r.room))}
            title="Taslim bo‘lish"
          >
            🏳️ Taslim
          </button>
          <button onClick={toggleSound} aria-pressed={sound} title="Ovoz">
            {sound ? '🔊 Ovoz' : '🔇 Ovoz'}
          </button>
        </footer>

        {liveNote ? <span className="pvp-live-note">{liveNote}</span> : null}
      </div>
    );
  }

  return (
    <div className="pvp-game">
      <div className="pvp-bar">
        <div className="pvp-code">
          <span className="tiny muted">Xona</span>
          <b>{room.id}</b>
          <button className="btn btn-mini" onClick={() => void copyCode()}>
            {copied ? 'Nusxalandi' : 'Nusxalash'}
          </button>
        </div>
        <span className="chip">
          {room.minutes}+{room.inc} · {room.you === 'white' ? 'oq' : 'qora'}
        </span>
        <button className="btn btn-mini" onClick={() => void quit()}>
          Chiqish
        </button>
      </div>

      {(() => {
        const total = room.totalPieces ?? 0;
        const remaining15 = 30 - (room.quietPlies ?? 0);
        const remainingEnd = total <= 3 ? 10 - (room.nocapPlies ?? 0) : Infinity;
        const remaining = Math.min(remaining15, remainingEnd);
        if (remaining > 0 && remaining <= 5) {
          return <div className="card" style={{ textAlign: 'center', padding: 8 }}>⏳ Durranggacha: {remaining} yurish qoldi</div>;
        }
        return null;
      })()}
      <div className="board-col">
        <div className={`pvp-player ${topActive ? 'active' : ''}`}>
          <span>
            {topName ?? 'Kutilmoqda…'}
            <span className="tiny muted"> · ELO {topElo}</span>
          </span>
          <b className="pvp-clock">{clockText(topLeft)}</b>
        </div>

        <Board fen={room.fen} onMove={myTurn ? (m) => void onMove(m) : undefined} interactive={myTurn} flipped={room.you === 'black'} />

        <div className={`pvp-player ${bottomActive ? 'active' : ''}`}>
          <span>
            {bottomName ?? 'Siz'}
            <span className="tiny muted"> · ELO {bottomElo}</span>
          </span>
          <b className="pvp-clock">{clockText(bottomLeft)}</b>
        </div>
      </div>

      <div className="side">
        <div className="card">
          <h3>{room.status === 'waiting' ? 'Raqib kutilmoqda' : 'Natija'}</h3>
          {room.status === 'waiting' ? (
            <>
              <p className="small muted" style={{ marginTop: 0 }}>
                ELO bo‘yicha raqib qidirilmoqda. Kodni do‘stingizga ham yuborishingiz mumkin — u shu kod bilan kiradi.
              </p>
              <div className="pvp-big-code">{room.id}</div>
            </>
          ) : null}
          {room.status === 'finished' ? (
            <>
              <p className="small" style={{ marginTop: 0 }}>{resultText(room)}</p>
              <p className="small" style={{ margin: '0 0 8px' }}>
                Reyting: <b>{room.yourElo}</b>
                {room.eloDelta ? ` (${room.eloDelta > 0 ? '+' : ''}${room.eloDelta})` : ''}
              </p>
              <button
                className="btn btn-primary"
                style={{ width: '100%', marginBottom: 8 }}
                onClick={() => onQuickReview(room.id)}
              >
                📊 Partiyani tahlil qilish
              </button>
              <button className="btn" style={{ width: '100%', marginBottom: 8 }} onClick={onHistory}>
                📜 O‘yinlar tarixi
              </button>
              <button className="btn" style={{ width: '100%' }} onClick={() => void quit()}>
                Yangi o‘yin
              </button>
            </>
          ) : null}
          {note ? <span className="acct-msg bad">{note}</span> : null}
        </div>
      </div>
    </div>
  );
}
