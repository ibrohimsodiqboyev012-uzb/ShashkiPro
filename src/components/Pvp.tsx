import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Board } from './Board';
import { earnCoins, setElo, spendCoins, useAccount } from '../lib/account';
import { touchStreak } from '../lib/streak';
import {
  haptic,
  hapticNotify,
  playCapture,
  playClick,
  playCrown,
  playLose,
  playMove,
  playWin,
  setSoundOn,
  soundOn,
} from '../lib/sound';
import {
  CONTROLS,
  KIND_UZ,
  acceptDraw,
  clockText,
  createRoom,
  declineDraw,
  fetchOnline,
  fetchRating,
  joinRoom,
  leaveRoom,
  offerDraw,
  quickMatch,
  resignRoom,
  roomState,
  sendMove,
  type PvpOnlineRow,
  type PvpRoom,
  type TimeControl,
} from '../lib/pvp';
import { applyMove, parseFen, toFen, isKingPiece, type Move } from '../engine/rules';

const POLL_MS = 800;

/** Har o‘yinchining stavkasi (tanga): g‘olib ikki stavkani oladi. */
const STAKE = 10;
/** Raqib shuncha jim tursa, ogohlantirish ko‘rinadi. */
const AFK_WARN_MS = 12_000;
/** Shu vaqtdan keyin server texnik mag‘lubiyat yozadi. */
const AFK_LIMIT_MS = 35_000;

/** Taxtadagi donalar soni va damkalar soni. */
function boardStats(fen: string): { total: number; kings: number } {
  let total = 0;
  let kings = 0;
  for (const piece of parseFen(fen).board) {
    if (!piece) continue;
    total += 1;
    if (piece === 2 || piece === 4) kings += 1;
  }
  return { total, kings };
}

/** Natija sababi (modal va kartada bir xil ko‘rinadi). */
const REASON_UZ: Record<string, string> = {
  resign: 'Taslim bo‘lish',
  time: 'Vaqt tugadi',
  leave: 'O‘yindan chiqish',
  nomoves: 'Yurish qolmadi',
  afk: 'Raqib aloqasi uzildi',
  draw: 'Kelishuv bo‘yicha durrang',
  repetition: 'Pozitsiya 3 marta takrorlandi',
  fifteen: '15 yurish qoidasi bo‘yicha durrang',
  endgame: 'Endshpil qoidasi bo‘yicha durrang',
};

/** Katta sarlavha: yutdim / yutqazdim / durrang. */
function resultTitle(room: PvpRoom): string {
  if (room.result === 'draw') return '🤝 Durrang';
  if (room.you && room.result === room.you) return '🏆 Siz yutdingiz!';
  return '😞 Siz yutqazdingiz';
}

/** Stavka va yutuq har partiya uchun bir marta yoziladi. */
function payoutKey(roomId: string): string {
  return `shashki.pvp.payout.${roomId}`;
}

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
  /** «🏠 Bosh sahifaga» — o‘yindan chiqib asosiy sahifaga qaytadi. */
  onHome: () => void;
  /** Arena o‘yini: tugagach tugma «Turnirga qaytish» bo‘ladi. */
  arenaMode?: boolean;
}

export function Pvp({ initialRoom, onQuickReview, onHistory, onHome, arenaMode = false }: Props) {
  const wallet = useAccount();
  const [room, setRoom] = useState<PvpRoom | null>(null);
  const [now, setNow] = useState(Date.now());
  const [submitting, setSubmitting] = useState(false);
  const [drawNote, setDrawNote] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState<{ waiting: PvpOnlineRow[]; live: number }>({ waiting: [], live: 0 });
  const [minutes, setMinutes] = useState('5');
  const [inc, setInc] = useState('3');
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [variant, setVariant] = useState<'standard' | 'idf'>('standard');
  const [searchLabel, setSearchLabel] = useState<string | null>(null);
  const [sound, setSound] = useState<boolean>(() => soundOn());
  /** «Ha / Yo‘q» tasdiqlash oynasi. */
  const [confirm, setConfirm] = useState<'draw' | 'resign' | null>(null);
  /** Durang taklifi tugash vaqti (ms). */
  const [drawDeadline, setDrawDeadline] = useState(0);
  const drawSeen = useRef<string | null>(null);
  const stakedRef = useRef<string | null>(null);
  const settledRef = useRef<string | null>(null);
  const finishFx = useRef<string | null>(null);
  const soundPos = useRef<{ fen: string; total: number; kings: number } | null>(null);
  const expiredRef = useRef<string | null>(null);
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

  // Lobbida: hozir raqib kutayotgan o'yinchilar ro'yxati (5 sekundda bir yangilanadi).
  useEffect(() => {
    if (room) return;
    let cancelled = false;
    const pull = async () => {
      const info = await fetchOnline();
      if (!cancelled) setOnline(info);
    };
    void pull();
    const timer = window.setInterval(() => void pull(), 5000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [room?.id]);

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

  // Stavka: o‘yin boshlanganda tanga yechiladi (partiya uchun bir marta).
  useEffect(() => {
    if (!room || room.status === 'waiting') return;
    if (stakedRef.current === room.id) return;
    stakedRef.current = room.id;
    try {
      const key = `shashki.pvp.stake.${room.id}`;
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
    } catch {
      /* xotira yopiq — baribir yechamiz */
    }
    spendCoins(STAKE);
  }, [room?.id, room?.status]);

  // Natija: g‘olib bankni (2x stavka) oladi, durrangda stavka qaytadi.
  useEffect(() => {
    if (!room || room.status !== 'finished' || !room.you) return;
    if (settledRef.current === room.id) return;
    settledRef.current = room.id;
    try {
      const key = payoutKey(room.id);
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, '1');
    } catch {
      /* xotira yopiq — baribir beramiz */
    }
    if (room.result === room.you) earnCoins(STAKE * 2, 'pvp-win');
    else if (room.result === 'draw') earnCoins(STAKE, 'pvp-draw');
  }, [room?.id, room?.status, room?.result, room?.you]);

  // Durang taklifi: 15 sekundlik taymer.
  useEffect(() => {
    if (!room?.drawOffer) {
      drawSeen.current = null;
      setDrawDeadline(0);
      return;
    }
    if (drawSeen.current === room.drawOffer) return;
    drawSeen.current = room.drawOffer;
    setDrawDeadline(Date.now() + Math.max(2000, room.drawOfferLeft || 15_000));
  }, [room?.drawOffer, room?.drawOfferLeft]);

  // Yurish ovozi va vibratsiyasi: taxtani oldingi holat bilan solishtiramiz.
  useEffect(() => {
    if (!room) return;
    const stat = boardStats(room.fen);
    const prev = soundPos.current;
    soundPos.current = { fen: room.fen, total: stat.total, kings: stat.kings };
    if (!prev || prev.fen === room.fen) return;
    if (stat.kings > prev.kings) {
      playCrown();
      haptic('heavy');
    } else if (prev.total > stat.total) {
      playCapture();
      haptic('medium');
    } else {
      playMove();
      haptic('light');
    }
  }, [room?.fen]);

  // G‘alaba / mag‘lubiyat / durrang ovozi.
  useEffect(() => {
    if (!room || room.status !== 'finished' || !room.you) return;
    if (finishFx.current === room.id) return;
    finishFx.current = room.id;
    if (room.result === 'draw') {
      playClick();
      hapticNotify('warning');
    } else if (room.result === room.you) {
      playWin();
      hapticNotify('success');
    } else {
      playLose();
      hapticNotify('error');
    }
  }, [room?.id, room?.status, room?.result, room?.you]);

  // Soat 00:00 bo‘lishi bilan holatni darhol so‘raymiz: server o‘yinni
  // shu soniyada yakunlaydi, kutib o‘tirmaymiz.
  useEffect(() => {
    if (!room || room.status !== 'playing') return;
    const at = Date.parse(room.turnAt);
    const drift = Number.isFinite(at) ? Math.max(0, now + serverOffsetRef.current - at) : 0;
    const white = room.whiteLeft - (room.turn === 'white' ? drift : 0);
    const black = room.blackLeft - (room.turn === 'black' ? drift : 0);
    if (white > 0 && black > 0) return;
    if (expiredRef.current === room.id) return;
    expiredRef.current = room.id;
    void roomState(room.id).then((res) => {
      if (res.ok && res.room) apply(res.room);
    });
  }, [room?.id, room?.status, room?.turnAt, room?.whiteLeft, room?.blackLeft, room?.turn, now, apply]);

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

  /** «🏠 Bosh sahifaga»: xonani tashlab, asosiy sahifaga o‘tadi. */
  const goHome = () => {
    setRoom(null);
    setNote(null);
    setConfirm(null);
    onHome();
  };

  /** Tasdiqlangandan keyingi taslim. */
  const resignNow = async () => {
    if (!room || submitting) return;
    setConfirm(null);
    const res = await resignRoom(room.id);
    if (res.ok && res.room) apply(res.room);
    else setNote(res.message ?? 'Taslim yozilmadi.');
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

  /** Xona havolasini do'stga yoki guruhga Telegram orqali ulashadi. */
  const shareRoom = () => {
    if (!room) return;
    const link = `https://t.me/ShashkiProbot/app?startapp=room_${room.id}`;
    const text = `♟ Shashki Pro — men bilan shashka o‘ynang! Xona kodi: ${room.id}`;
    const url = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
    const tg = (
      window as unknown as {
        Telegram?: { WebApp?: { openTelegramLink?: (u: string) => void; openLink?: (u: string) => void } };
      }
    ).Telegram?.WebApp;
    if (tg?.openTelegramLink) tg.openTelegramLink(url);
    else if (tg?.openLink) tg.openLink(url);
    else window.open(url, '_blank');
  };

  /** «Hozir onlayn» ro'yxatidagi kutayotgan o'yinchiga qo'shiladi. */
  const joinOnline = async (code: string) => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    const res = await joinRoom(code, wallet.name);
    setBusy(false);
    if (res.ok && res.room) apply(res.room);
    else setNote(res.message ?? 'Xonaga qo‘shilib bo‘lmadi.');
  };

  if (!room) {
    return (
      <div className="pvp-lobby">
        <div className="card">
          <div className="spread" style={{ alignItems: 'center', marginBottom: 8 }}>
            <h3 style={{ margin: 0 }}>Tez o‘yin — ELO bo‘yicha raqib</h3>
            <details className="pvp-info" style={{ margin: 0 }}>
              <summary>ⓘ</summary>
              <p className="small muted" style={{ margin: '6px 0 0' }}>
                «Tez o‘yin» reytingi yaqin raqibni topadi. Stavka: <b>{STAKE} tanga</b> · g‘olib {STAKE * 2} tanga va{' '}
                <b>+15 ELO</b>, mag‘lub <b>-15 ELO</b>. Durrangda stavka qaytadi. Raqib ELO farqi ±200 dan oshmaydi.
              </p>
            </details>
          </div>
          <label className="switch" style={{ marginBottom: 10, marginTop: 8 }}>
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
          <div className="spread" style={{ alignItems: 'center', marginBottom: 8 }}>
            <h3 style={{ margin: 0 }}>👥 Do‘st bilan o‘ynash (shaxsiy xona)</h3>
            <details className="pvp-info" style={{ margin: 0 }}>
              <summary>ⓘ</summary>
              <p className="small muted" style={{ margin: '6px 0 0' }}>
                Kod bilan do‘stingizni chaqiring. Stavka: {STAKE} tanga · g‘olib {STAKE * 2} tanga.
              </p>
            </details>
          </div>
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

        <div className="card">
          <h3>🟢 Hozir onlayn</h3>
          {online.waiting.length === 0 ? (
            <p className="small muted" style={{ margin: '6px 0 0' }}>
              Hozir raqib kutayotgan o‘yinchi yo‘q. «Tez o‘yin»ni bosib qidiruvni boshlang.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {online.waiting.map((p) => (
                <div key={p.id} className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="small">
                    <b>
                      {p.medal ? `${p.medal} ` : ''}
                      {p.name}
                    </b>{' '}
                    <span className="muted">
                      · ELO {p.elo} · {p.minutes}+{p.inc}
                      {p.variant === 'idf' ? ' · 🎲 Jerebyovka' : ''}
                    </span>
                  </span>
                  <button
                    className="btn btn-mini btn-primary"
                    onClick={() => void joinOnline(p.id)}
                    disabled={busy}
                  >
                    ⚔️ O‘ynash
                  </button>
                </div>
              ))}
            </div>
          )}
          {online.live > 0 ? (
            <p className="tiny muted" style={{ marginBottom: 0 }}>
              Hozir {online.live} ta jonli partiya ketmoqda.
            </p>
          ) : null}
        </div>

        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 style={{ margin: 0 }}>Reyting</h3>
            <span className="chip">ELO {wallet.elo}</span>
          </div>
          <p className="small muted" style={{ margin: '6px 0 0' }}>
            Raqib ELO farqi ±200 dan oshmaydigan xonadan olinadi. Har partiya: +15 / −15 ELO.
          </p>
          <button className="btn btn-mini" style={{ marginTop: 10 }} onClick={onHistory}>
            📜 O‘yinlar tarixi
          </button>
          {note ? <span className="acct-msg bad">{note}</span> : null}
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
          <button className="btn btn-primary" style={{ marginTop: 12, marginRight: 8 }} onClick={shareRoom}>
            📨 Do‘stga yuborish
          </button>
          <button className="btn" style={{ marginTop: 12 }} onClick={() => void cancelSearch()}>
            Bekor qilish
          </button>
          {note ? <span className="acct-msg bad">{note}</span> : null}
        </div>
      </div>
    );
  }

  const running = room.status === 'playing';
  const won = room.status === 'finished' && Boolean(room.you) && room.result === room.you;
  const turnAtMs = Date.parse(room.turnAt);
  const drift = running && Number.isFinite(turnAtMs) ? Math.max(0, now + serverOffsetRef.current - turnAtMs) : 0;
  const whiteLeft = room.whiteLeft - (running && room.turn === 'white' ? drift : 0);
  const blackLeft = room.blackLeft - (running && room.turn === 'black' ? drift : 0);
  const myTurn = running && room.you === room.turn && !submitting;

  const topLeft = room.you === 'black' ? whiteLeft : blackLeft;
  const topName = room.you === 'black' ? room.white : room.black;
  const topMedal = room.you === 'black' ? room.whiteMedal : room.blackMedal;
  const topElo = room.you === 'black' ? room.whiteElo : room.blackElo;
  const bottomLeft = room.you === 'black' ? blackLeft : whiteLeft;
  const bottomName = room.you === 'black' ? room.black : room.white;
  const bottomMedal = room.you === 'black' ? room.blackMedal : room.whiteMedal;
  const bottomElo = room.you === 'black' ? room.blackElo : room.whiteElo;
  const topActive = running && ((room.you === 'black' && room.turn === 'white') || (room.you !== 'black' && room.turn === 'black'));
  const bottomActive = running && !topActive;

  // Durranggacha qolgan yurishlar — kichik ekranda ogohlantirish uchun.
  const liveTotal = room.totalPieces ?? 0;
  const liveRemaining = Math.min(
    30 - (room.quietPlies ?? 0),
    liveTotal <= 3 ? 10 - (room.nocapPlies ?? 0) : Infinity,
  );
  const drawLeft = drawDeadline ? Math.max(0, drawDeadline - now) : 0;
  const offerNote = room.drawOffer && drawLeft > 0 ? `⏳ Durang taklifi: ${Math.ceil(drawLeft / 1000)}s` : null;
  // Raqib aloqasi: oxirgi javobidan beri qancha vaqt o‘tdi.
  const oppSeenMs = room.oppSeen ? Date.parse(room.oppSeen) : 0;
  const oppGone = running && oppSeenMs ? Math.max(0, now + serverOffsetRef.current - oppSeenMs) : 0;
  const afkOn = running && oppGone > AFK_WARN_MS;
  const afkLeft = Math.max(0, Math.ceil((AFK_LIMIT_MS - oppGone) / 1000));
  const liveNote =
    drawNote ??
    offerNote ??
    (liveRemaining > 0 && liveRemaining <= 5 ? `⏳ Durranggacha: ${liveRemaining} yurish qoldi` : null);

  /** O‘yin paytida: bitta ekran — kompakt panel, katta taxta, pastki tugmalar. */
  if (room.status === 'playing') {
    return (
      <div className="pvp-live">
        {room.drawOffer === 'them' && drawLeft > 0 ? (
          <div className="pvp-confirm" role="dialog" aria-label="Durang taklifi">
            <b>Raqibingiz durang taklif qilmoqda. Rozimisiz?</b>
            <span className="pvp-confirm-timer">{Math.ceil(drawLeft / 1000)}s</span>
            <div className="pvp-confirm-row">
              <button className="btn btn-primary" onClick={() => void answerDraw(true)}>
                ✅ Qabul qilish
              </button>
              <button className="btn" onClick={() => void answerDraw(false)}>
                ❌ Rad etish
              </button>
            </div>
          </div>
        ) : null}

        <header className="pvp-live-top">
          <div className={`pl ${topActive ? 'on' : ''}`}>
            <span className="pl-name">
              {topMedal ? `${topMedal} ` : ''}
              {topName ?? 'Kutilmoqda…'}
            </span>
            <b className="pl-clock">{clockText(topLeft)}</b>
          </div>
          <div className={`pl ${bottomActive ? 'on' : ''}`}>
            <span className="pl-name">
              {bottomMedal ? `${bottomMedal} ` : ''}
              {bottomName ?? 'Siz'}
            </span>
            <b className="pl-clock">{clockText(bottomLeft)}</b>
          </div>
          <button
            type="button"
            className="pvp-sound"
            onClick={toggleSound}
            aria-pressed={sound}
            title={sound ? 'Ovozni o‘chirish' : 'Ovozni yoqish'}
          >
            {sound ? '🔊' : '🔇'}
          </button>
        </header>

        {afkOn ? (
          <div className="pvp-live-afk">📴 Raqib aloqasi uzildi, kutilmoqda: {afkLeft}s…</div>
        ) : null}

        <div className="pvp-live-board">
          <Board
            fen={room.fen}
            onMove={myTurn ? (m) => void onMove(m) : undefined}
            flipped={room.you === 'black'}
            interactive={myTurn}
          />
        </div>

        <footer className="pvp-live-foot">
          <button
            onClick={() => setConfirm('draw')}
            disabled={room.drawOffer !== null || submitting || room.drawsLeft <= 0}
            title={
              room.drawsLeft > 0
                ? `Durrang taklif qilish (qoldi: ${room.drawsLeft})`
                : 'Durang taklifi limiti tugadi (2 marta)'
            }
          >
            {room.drawOffer === 'you' ? '⏳ Taklif' : `🤝 Durang · ${room.drawsLeft}`}
          </button>
          <button className="danger" onClick={() => setConfirm('resign')} title="Taslim bo‘lish">
            🏳️ Taslim
          </button>
        </footer>

        {liveNote ? <span className="pvp-live-note">{liveNote}</span> : null}

        {confirm ? (
          <div className="pvp-confirm" role="dialog" aria-label="Tasdiqlash">
            <b>
              {confirm === 'draw'
                ? 'Raqibga durang taklif qilmoqchimisiz?'
                : 'Rostdan ham taslim bo‘lmoqchimisiz? Sizga mag‘lubiyat yoziladi.'}
            </b>
            <div className="pvp-confirm-row">
              <button
                className="btn btn-primary"
                onClick={() => {
                  if (confirm === 'draw') {
                    setConfirm(null);
                    void askDraw();
                  } else {
                    void resignNow();
                  }
                }}
              >
                ✅ Ha
              </button>
              <button className="btn" onClick={() => setConfirm(null)}>
                ❌ Yo‘q
              </button>
            </div>
          </div>
        ) : null}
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
              <button
                className="btn btn-primary"
                style={{ width: '100%', marginTop: 10 }}
                onClick={shareRoom}
              >
                📨 Do‘stga yuborish
              </button>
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

      {room.status === 'finished' ? (
        <div className="pvp-result" role="dialog" aria-label="O‘yin natijasi">
          <div className="pvp-result-card">
            <h3>{resultTitle(room)}</h3>
            <p className="small muted" style={{ margin: '2px 0 10px' }}>
              {REASON_UZ[room.resultReason ?? ''] ?? 'O‘yin tugadi'} · {room.minutes}+{room.inc}
            </p>
            <div className="pvp-result-stats">
              <div>
                <span className="tiny muted">Reyting</span>
                <b>{room.yourElo}</b>
              </div>
              <div>
                <span className="tiny muted">O‘zgarish</span>
                <b className={room.eloDelta >= 0 ? 'pvp-up' : 'pvp-down'}>
                  {room.eloDelta > 0 ? '+' : ''}
                  {room.eloDelta}
                </b>
              </div>
              <div>
                <span className="tiny muted">Yurishlar</span>
                <b>{room.moves.length}</b>
              </div>
            </div>
            {won ? (
              <div className="pvp-result-reward">🪙 +{STAKE * 2} tanga — bank</div>
            ) : room.result === 'draw' ? (
              <div className="pvp-result-reward">🪙 +{STAKE} tanga — stavka qaytarildi</div>
            ) : (
              <div className="pvp-result-reward pvp-lost">🪙 -{STAKE} tanga — stavka</div>
            )}
            <button
              className="btn btn-primary"
              style={{ width: '100%', marginTop: 12 }}
              onClick={() => onQuickReview(room.id)}
            >
              📊 Partiyani tahlil qilish
            </button>
            <button className="btn" style={{ width: '100%', marginTop: 8 }} onClick={goHome}>
              {arenaMode ? '🏟 Turnirga qaytish' : '🏠 Bosh sahifaga'}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
