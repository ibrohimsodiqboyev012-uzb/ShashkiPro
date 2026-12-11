import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Panel } from './Panel';
import {
  START_FEN,
  applyMove,
  colorOf,
  isKingPiece,
  legalMoves,
  moveNotation,
  parseFen,
  toFen,
} from '../engine/rules';
import { asTemplate, detectCombo, findTemplates, replayNotation, type ReelsTemplate } from '../lib/reels';
import { fetchHistory, fetchHistoryGame, type PvpHistoryItem } from '../lib/pvp';
import type { ArchiveGame } from '../lib/types';

const BASE = import.meta.env.BASE_URL;
const W = 1080;
const H = 1920;

type Source = 'templates' | 'mine';

interface Plan {
  fens: string[];
  uci: string[];
  comboStart: number;
  leadIn: number;
  drop: number;
  normalStep: number;
  comboStep: number;
  total: number;
}

/** PVP tarixidagi yurishlarni yozuvga aylantiradi. */
function historyMoves(moves: Array<{ from: number; to: number; captured?: number[] }>): string[] | null {
  let pos = parseFen(START_FEN);
  const out: string[] = [];
  for (const stored of moves) {
    const legal = legalMoves(pos);
    const same = legal.filter((m) => m.from === stored.from && m.to === stored.to);
    const caps = stored.captured?.length ?? 0;
    const chosen = same.find((m) => m.caps.length === caps) ?? same[0] ?? null;
    if (!chosen) return null;
    pos = applyMove(pos, chosen);
    out.push(moveNotation(chosen));
  }
  return out.length ? out : null;
}

/** Reels video generatori: musiqa, Drop Time va kombinatsiya. */
export function Reels({ onClose }: { onClose: () => void }) {
  const [source, setSource] = useState<Source>('templates');
  const [templates, setTemplates] = useState<ReelsTemplate[] | null>(null);
  const [mine, setMine] = useState<PvpHistoryItem[] | null>(null);
  const [selected, setSelected] = useState<ReelsTemplate | null>(null);
  const [comboMove, setComboMove] = useState('16');
  const [dropTime, setDropTime] = useState('12.5');
  const [audioName, setAudioName] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [recording, setRecording] = useState(false);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const freqRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const destRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const startedRef = useRef(0);
  const pulseRef = useRef(0);
  const bassRef = useRef(0);
  const lastHitRef = useRef(0);

  // 1. Arxivdan tayyor shablonlar.
  useEffect(() => {
    let dead = false;
    fetch(`${BASE}data/games.json`)
      .then((r) => r.json() as Promise<ArchiveGame[]>)
      .then((games) => {
        if (dead) return;
        const list = findTemplates(games, 15);
        setTemplates(list);
        if (list[0]) {
          setSelected(list[0]);
          setComboMove(String(list[0].comboPly + 1));
        }
      })
      .catch(() => setNote('Partiya bazasi yuklanmadi.'));
    return () => {
      dead = true;
    };
  }, []);

  // 2. O'yinlar tarixi (PVP).
  useEffect(() => {
    if (source !== 'mine' || mine) return;
    void fetchHistory().then(setMine);
  }, [source, mine]);

  const plan = useMemo<Plan>(() => {
    const replay = selected ? replayNotation(selected.moves) : null;
    const fens = replay?.fens ?? [START_FEN];
    const uci = replay?.moves.map((m) => m.uci) ?? [];
    const total = uci.length;
    const wanted = Math.max(1, Math.round(Number(comboMove) || 1));
    const comboStart = Math.max(1, Math.min(wanted, Math.max(1, total - 1)));
    const leadIn = 1.2;
    const asked = Number(dropTime);
    const drop = Number.isFinite(asked) && asked > leadIn + 0.4 ? asked : leadIn + comboStart * 0.42;
    const normalStep = comboStart > 0 ? Math.max(0.14, (drop - leadIn) / comboStart) : 0.3;
    const comboStep = 0.5;
    const comboLen = Math.max(1, total - comboStart);
    return {
      fens: fens.slice(0, total + 1),
      uci,
      comboStart,
      leadIn,
      drop,
      normalStep,
      comboStep,
      total: drop + comboLen * comboStep + 1.2,
    };
  }, [selected, comboMove, dropTime]);

  /** Yurish indeksini vaqt bo'yicha topadi. */
  const plyAt = useCallback(
    (t: number) => {
      if (t < plan.leadIn) return 0;
      if (t < plan.drop) return Math.min(plan.comboStart, Math.ceil((t - plan.leadIn) / plan.normalStep));
      return Math.min(plan.uci.length, plan.comboStart + Math.ceil((t - plan.drop) / plan.comboStep));
    },
    [plan],
  );

  const draw = useCallback(
    (ply: number, pulse: number, t: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Fon.
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#0b1220');
      bg.addColorStop(1, '#060a12');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // Radar halqalari: bass zarbasida kattalashadi.
      const cx = W / 2;
      const cy = 980;
      for (let i = 0; i < 4; i++) {
        const r = 300 + i * 110 + pulse * (26 + i * 12);
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(87, 201, 184, ${0.16 - i * 0.03 + pulse * 0.12})`;
        ctx.lineWidth = 3;
        ctx.stroke();
      }

      // Sarlavha.
      ctx.textAlign = 'center';
      ctx.fillStyle = '#e8b65a';
      ctx.font = 'bold 46px sans-serif';
      ctx.fillText('SHASHKI PRO', W / 2, 110);
      ctx.fillStyle = '#9fb0c7';
      ctx.font = '34px sans-serif';
      ctx.fillText(selected ? `${selected.white} — ${selected.black}` : 'Partiya tanlanmagan', W / 2, 164);

      // Doska (bass bilan yengil zoom).
      const size = 944;
      const cell = size / 8;
      const x0 = (W - size) / 2;
      const y0 = 470;
      const scale = 1 + pulse * 0.025;
      ctx.save();
      ctx.translate(W / 2, y0 + size / 2);
      ctx.scale(scale, scale);
      ctx.translate(-W / 2, -(y0 + size / 2));

      ctx.shadowColor = 'rgba(230, 188, 120, 0.35)';
      ctx.shadowBlur = 40;
      ctx.fillStyle = '#151d29';
      ctx.beginPath();
      ctx.roundRect(x0 - 16, y0 - 16, size + 32, size + 32, 26);
      ctx.fill();
      ctx.shadowBlur = 0;

      for (let rank = 7; rank >= 0; rank--) {
        for (let file = 0; file < 8; file++) {
          const dark = (file + rank) % 2 === 0;
          ctx.fillStyle = dark ? '#8a6547' : '#efe2c9';
          ctx.fillRect(x0 + file * cell, y0 + (7 - rank) * cell, cell, cell);
        }
      }

      const pos = parseFen(plan.fens[Math.min(ply, plan.fens.length - 1)] ?? START_FEN);
      for (let rank = 7; rank >= 0; rank--) {
        for (let file = 0; file < 8; file++) {
          const sq = rank * 8 + file;
          const piece = pos.board[sq];
          if (!piece) continue;
          const cxSq = x0 + file * cell + cell / 2;
          const cySq = y0 + (7 - rank) * cell + cell / 2;
          const radius = cell * 0.38;
          const king = isKingPiece(piece);
          const white = colorOf(piece) === 1;
          const grad = ctx.createRadialGradient(cxSq - radius * 0.3, cySq - radius * 0.35, radius * 0.2, cxSq, cySq, radius);
          if (white) {
            grad.addColorStop(0, '#fffdf7');
            grad.addColorStop(1, '#c9b28d');
          } else {
            grad.addColorStop(0, '#566072');
            grad.addColorStop(1, '#0d1117');
          }
          ctx.beginPath();
          ctx.arc(cxSq, cySq, radius, 0, Math.PI * 2);
          ctx.fillStyle = grad;
          ctx.fill();
          ctx.lineWidth = 3;
          ctx.strokeStyle = white ? '#8d7455' : '#05080c';
          ctx.stroke();
          if (king) {
            ctx.beginPath();
            ctx.arc(cxSq, cySq, radius * 0.52, 0, Math.PI * 2);
            ctx.strokeStyle = '#e8b65a';
            ctx.lineWidth = 5;
            ctx.stroke();
          }
        }
      }
      ctx.restore();

      // KOMBINATSIYA! yozuvi.
      if (t >= plan.drop) {
        const flash = pulse * 0.5 + 0.5;
        ctx.save();
        ctx.globalAlpha = flash;
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffd88a';
        ctx.font = 'bold 96px sans-serif';
        ctx.shadowColor = 'rgba(255, 196, 92, 0.8)';
        ctx.shadowBlur = 30;
        ctx.fillText('KOMBINATSIYA!', W / 2, 380);
        ctx.restore();
      }

      // Jarayon chizig'i.
      const ratio = Math.max(0, Math.min(1, t / plan.total));
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(80, H - 150, W - 160, 12);
      const bar = ctx.createLinearGradient(80, 0, W - 80, 0);
      bar.addColorStop(0, '#4fbfae');
      bar.addColorStop(1, '#e6bc78');
      ctx.fillStyle = bar;
      ctx.fillRect(80, H - 150, (W - 160) * ratio, 12);

      ctx.textAlign = 'center';
      ctx.fillStyle = '#8494ad';
      ctx.font = '32px sans-serif';
      ctx.fillText(
        selected ? `${Math.min(ply, plan.uci.length)} / ${plan.uci.length} yurish` : '',
        W / 2,
        H - 100,
      );
      ctx.fillStyle = '#e8b65a';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText('@ShashkiProbot', W / 2, H - 52);
    },
    [plan, selected],
  );

  // Bo'sh holatdagi kadr.
  useEffect(() => {
    draw(0, 0, 0);
  }, [draw]);

  const stop = useCallback(() => {
    if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    setPlaying(false);
    if (audioRef.current) audioRef.current.pause();
    if (recRef.current && recRef.current.state !== 'inactive') recRef.current.stop();
  }, []);

  const ensureAudioGraph = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return null;
    if (!audioCtxRef.current) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      const ctx = new Ctor();
      const source = ctx.createMediaElementSource(audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.7;
      const dest = ctx.createMediaStreamDestination();
      source.connect(analyser);
      analyser.connect(dest);
      analyser.connect(ctx.destination);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      destRef.current = dest;
      freqRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    }
    void audioCtxRef.current?.resume();
    return analyserRef.current;
  }, []);

  const frame = useCallback(() => {
    const audio = audioRef.current;
    const analyser = analyserRef.current;
    const now = Date.now();

    // Bass zarbasi: past chastota energiyasi keskin ko'tarilsa puls.
    if (analyser && freqRef.current && audio && !audio.paused) {
      analyser.getByteFrequencyData(freqRef.current);
      const ctx = audioCtxRef.current;
      const limit = ctx ? Math.max(2, Math.round(180 / (ctx.sampleRate / analyser.fftSize))) : 6;
      let sum = 0;
      for (let i = 0; i < limit; i++) sum += freqRef.current[i];
      const bass = sum / limit;
      const prev = bassRef.current;
      if (bass > 70 && bass > prev * 1.2 && now - lastHitRef.current > 190) {
        pulseRef.current = 1;
        lastHitRef.current = now;
      }
      bassRef.current = prev * 0.7 + bass * 0.3;
    }
    pulseRef.current *= 0.9;

    const t = audio && !audio.paused ? audio.currentTime : (now - startedRef.current) / 1000;
    const ply = plyAt(t);
    draw(ply, pulseRef.current, t);

    if (t >= plan.total) {
      stop();
      return;
    }
    rafRef.current = window.requestAnimationFrame(frame);
  }, [draw, plan.total, plyAt, stop]);

  const play = useCallback(async () => {
    if (!selected) {
      setNote('Avval partiyani tanlang.');
      return;
    }
    if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    pulseRef.current = 0;
    bassRef.current = 0;
    startedRef.current = Date.now();
    const audio = audioRef.current;
    if (audio) {
      ensureAudioGraph();
      audio.currentTime = 0;
      try {
        await audio.play();
      } catch {
        setNote('Musiqa avtomatik boshlanmadi. Pleerning ▶ tugmasini bosing.');
      }
    }
    setPlaying(true);
    rafRef.current = window.requestAnimationFrame(frame);
  }, [ensureAudioGraph, frame, selected]);

  const record = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas || !selected) return;
    setVideoUrl(null);
    await play();
    const stream = canvas.captureStream(30);
    const dest = destRef.current;
    if (dest) for (const track of dest.stream.getAudioTracks()) stream.addTrack(track);
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
      ? 'video/webm;codecs=vp9,opus'
      : 'video/webm';
    const chunks: Blob[] = [];
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000 });
    rec.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    rec.onstop = () => {
      const blob = new Blob(chunks, { type: 'video/webm' });
      setVideoUrl(URL.createObjectURL(blob));
      setRecording(false);
    };
    recRef.current = rec;
    rec.start();
    setRecording(true);
    window.setTimeout(() => {
      if (rec.state !== 'inactive') rec.stop();
    }, (plan.total + 0.3) * 1000);
  }, [play, plan.total, selected]);

  const pickTemplate = (id: string) => {
    const item = templates?.find((t) => t.id === id) ?? null;
    setSelected(item);
    if (item) setComboMove(String(item.comboPly + 1));
    setVideoUrl(null);
  };

  const pickMine = async (id: string) => {
    const game = await fetchHistoryGame(id);
    if (!game) {
      setNote('O‘yin yuklanmadi.');
      return;
    }
    const moves = historyMoves(game.moves);
    if (!moves) {
      setNote('Bu o‘yinning yurishlari to‘liq emas.');
      return;
    }
    const template = asTemplate(
      { id: game.id, white: game.white, black: game.black, date: game.playedAt, moves },
      detectCombo(moves),
    );
    setSelected(template);
    setComboMove(String(template.comboPly + 1));
    setVideoUrl(null);
  };

  const pickAudio = (file: File | null) => {
    if (!file) return;
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    setAudioUrl(URL.createObjectURL(file));
    setAudioName(file.name);
    // Yangi fayl — audio grafini qaytadan quramiz.
    audioCtxRef.current?.close().catch(() => undefined);
    audioCtxRef.current = null;
    analyserRef.current = null;
    destRef.current = null;
  };

  useEffect(() => stop, [stop]);

  return (
    <Panel title="REELS VIDEO GENERATOR" onClose={onClose} wide>
      <p className="small muted" style={{ marginTop: 0 }}>
        Musiqa yuklang, Drop Time ni yozing — oddiy yurishlar aynan shu soniyada tugaydi va «KOMBINATSIYA!» boshlanadi.
        Bass zarbalari doskani va radar halqalarini pulsatsiya qiladi.
      </p>

      <div className="reels">
        <div className="reels-side">
          <div className="card">
            <h4 style={{ marginTop: 0 }}>1. Partiya</h4>
            <div className="admin-tabs">
              <button className={`btn btn-mini ${source === 'templates' ? 'btn-primary' : ''}`} onClick={() => setSource('templates')}>
                Tayyor shablonlar
              </button>
              <button className={`btn btn-mini ${source === 'mine' ? 'btn-primary' : ''}`} onClick={() => setSource('mine')}>
                Mening o‘yinlarim
              </button>
            </div>

            {source === 'templates' ? (
              templates === null ? (
                <span className="tiny muted">Shablonlar yuklanmoqda…</span>
              ) : (
                <select className="acct-input" value={selected?.id ?? ''} onChange={(e) => pickTemplate(e.target.value)}>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.comboPly + 1}-yurishda kombinatsiya · {t.white} — {t.black}
                    </option>
                  ))}
                </select>
              )
            ) : mine === null ? (
              <span className="tiny muted">O‘yinlar yuklanmoqda…</span>
            ) : mine.length === 0 ? (
              <span className="tiny muted">PVP tarixida o‘yin yo‘q.</span>
            ) : (
              <select className="acct-input" value="" onChange={(e) => void pickMine(e.target.value)}>
                <option value="">— O‘yinni tanlang —</option>
                {mine.map((g) => (
                  <option key={g.id} value={g.id}>
                    {new Date(g.playedAt).toLocaleDateString()} · {g.you === 'white' ? g.black : g.white} · {g.id}
                  </option>
                ))}
              </select>
            )}

            <label className="admin-field" style={{ marginTop: 10 }}>
              <span className="tiny muted">Kombinatsiya qaysi yurishdan (1 = birinchi yurish)</span>
              <input
                className="acct-input"
                inputMode="numeric"
                value={comboMove}
                onChange={(e) => setComboMove(e.target.value.replace(/\D/g, ''))}
              />
            </label>
            {selected ? (
              <span className="tiny muted">
                {selected.white} — {selected.black} · {selected.moves.length} yurish
                {selected.comboSize ? ` · kombinatsiyada ${selected.comboSize} tosh` : ''}
              </span>
            ) : null}
          </div>

          <div className="card">
            <h4 style={{ marginTop: 0 }}>2. Musiqa va Drop Time</h4>
            <input
              type="file"
              accept="audio/*"
              onChange={(e) => pickAudio(e.target.files?.[0] ?? null)}
              className="tiny"
            />
            {audioUrl ? (
              <audio
                key={audioUrl}
                ref={audioRef}
                src={audioUrl}
                controls
                style={{ width: '100%', marginTop: 8 }}
                onEnded={() => setPlaying(false)}
              />
            ) : (
              <p className="tiny muted" style={{ marginBottom: 0 }}>
                Musiqa yuklanmasa, video jim yoziladi va vaqt oddiy hisobdan olinadi.
              </p>
            )}
            {audioName ? <span className="tiny muted">{audioName}</span> : null}

            <label className="admin-field" style={{ marginTop: 10 }}>
              <span className="tiny muted">🎵 Kombinatsiya boshlanadigan soniya (Drop Time)</span>
              <input
                className="acct-input"
                inputMode="decimal"
                value={dropTime}
                onChange={(e) => setDropTime(e.target.value.replace(/[^\d.]/g, ''))}
                placeholder="12.5"
              />
            </label>
            <span className="tiny muted">
              Oddiy yurish qadami: {plan.normalStep.toFixed(2)} s · kombinatsiya: {plan.comboStep} s · video:{' '}
              {plan.total.toFixed(1)} s
            </span>
          </div>

          <div className="card">
            <h4 style={{ marginTop: 0 }}>3. Yozish</h4>
            <div className="row">
              <button className="btn btn-primary" onClick={() => void play()} disabled={!selected || recording}>
                ▶ Ko‘rish
              </button>
              <button className="btn" onClick={stop} disabled={!playing && !recording}>
                ⏹ To‘xtatish
              </button>
              <button className="btn" onClick={() => void record()} disabled={!selected || recording}>
                {recording ? '⏺ Yozilmoqda…' : '⏺ Yozish'}
              </button>
            </div>
            {videoUrl ? (
              <a
                className="btn btn-mini"
                href={videoUrl}
                download={`shashki-reels-${(selected?.id ?? 'video').replace(/[^a-zA-Z0-9-]/g, '-').slice(0, 20)}.webm`}
                style={{ marginTop: 10 }}
              >
                ⬇ Videoni yuklab olish (.webm)
              </a>
            ) : null}
            {note ? <div className="feedback bad">{note}</div> : null}
          </div>
        </div>

        <div className="reels-stage">
          <canvas ref={canvasRef} width={W} height={H} className="reels-canvas" />
        </div>
      </div>
    </Panel>
  );
}
