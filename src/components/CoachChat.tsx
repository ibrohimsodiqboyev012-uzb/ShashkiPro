import { useEffect, useMemo, useRef, useState } from 'react';
import { coachReply, type OpeningsLike } from '../lib/coach';
import { PRICE, charge, coins, isPro } from '../lib/account';
import { chatComplete, chatStatus, type ChatResult } from '../lib/chatApi';
import { fmtScore } from '../lib/format';
import { splitGames, replayGame, gameStartPosition } from '../engine/pdn';
import { WHITE, applyMove, parseFen, parseMove, toFen } from '../engine/rules';
import type { useEngine } from '../lib/useEngine';

type Engine = ReturnType<typeof useEngine>;

interface Attachment {
  id: string;
  kind: 'image' | 'video' | 'file';
  name: string;
  url?: string;
  text?: string;
  frames?: string[];
}

interface Message {
  id: string;
  role: 'user' | 'coach';
  text: string;
  attachments?: Attachment[];
  pending?: boolean;
}

interface Props {
  engine: Engine;
  live: { fen: string; moves: string[] };
  openings?: OpeningsLike;
  side: 'white' | 'black';
  onArrow: (arrow: { from: number; to: number } | null) => void;
  onClose: () => void;
}

const QUICK = ['Eng yaxshi yurish?', 'Pozitsiyani baholang', 'Kombinatsiya bormi?', 'Qaysi debyut?'];

const nextId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `m${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export function CoachChat({ engine, live, openings, side, onArrow, onClose }: Props) {
  const [messages, setMessages] = useState<Message[]>([
    {
      id: nextId(),
      role: 'coach',
      text:
        'Salom! Men ustoz AI-man. Pozitsiya, eng kuchli yurish, kombinatsiya yoki debyut haqida so‘rang. ' +
        'PDN fayl, rasm yoki partiya videosini ham yuborishingiz mumkin.',
    },
  ]);
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [llm, setLlm] = useState(false);
  const [model, setModel] = useState<string | null>(null);
  const [provider, setProvider] = useState<string | null>(null);
  const [direct, setDirect] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    void chatStatus().then((data) => {
      setLlm(data.llm);
      setModel(data.model);
      setProvider(data.provider);
      setDirect(data.direct);
    });
  }, []);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy]);

  const ctx = useMemo(
    () => ({ fen: live.fen, moves: live.moves, side, analyze: engine.analyze, openings }),
    [live.fen, live.moves, side, engine.analyze, openings],
  );

  const push = (msg: Omit<Message, 'id'>) => {
    setMessages((prev) => [...prev, { id: nextId(), ...msg }]);
  };

  const coachSay = (text: string) => push({ role: 'coach', text });

  const askLlm = async (text: string, atts: Attachment[]): Promise<ChatResult | null> => {
    if (!llm) return { ok: false, code: 'no-key' };
    if (!isPro() && !charge(PRICE.coach)) {
      coachSay(
        `Ustoz AI savoli ${PRICE.coach} tanga turadi. Hisobingizda ${coins()} tanga bor. ` +
          'Masala yechib yoki partiya o‘ynab tanga yig‘ing. Pro obuna savollarni cheksiz qiladi.',
      );
      return null;
    }
    const images = atts.flatMap((a) => (a.kind === 'image' && a.url ? [a.url] : a.frames ?? []));
    const content: Array<Record<string, unknown>> = [{ type: 'text', text: text || 'Tahlil qiling.' }];
    for (const img of images) content.push({ type: 'image_url', image_url: { url: img } });
    const res = await chatComplete({
      messages: [
        {
          role: 'system',
          content:
            'Sen rus shashkasi (8×8) bo‘yicha ustoz AI-san. Javobni o‘zbek tilida, qisqa va aniq yoz. ' +
            `Joriy pozitsiya FEN: ${live.fen}. Yurishlar: ${live.moves.join(' ') || 'yo‘q'}. ` +
            'Rasm yoki video kadrlarida shashka taxtasi bo‘lsa, pozitsiyani o‘qib tahlil qil va eng yaxshi yurishni ayt.',
        },
        { role: 'user', content },
      ],
      max_tokens: 1200,
    });
    if (!res.ok || !res.answer) return res;
    coachSay(res.answer);
    return null;
  };

  const analysePdn = async (content: string) => {
    const games = splitGames(content);
    if (!games.length) {
      coachSay('Faylda PDN partiya topilmadi. Matn ichida [Event "…"] yoki yurishlar ketma-ketligi bo‘lishi kerak.');
      return;
    }
    const first = games[0];
    const replay = replayGame(first);
    if (!replay.ok) {
      coachSay(
        `Partiya qoidalarga mos emas: ${replay.error?.ply}-yurishdagi «${replay.error?.move}» o‘ynab bo‘lmaydi.`,
      );
      return;
    }
    if (replay.moves.length === 0) {
      coachSay('Partiyada yurishlar yo‘q.');
      return;
    }
    // replayGame returns compact position keys, so rebuild the readable FEN
    let last = gameStartPosition(first);
    for (const notation of first.moves) {
      const mv = parseMove(last, notation);
      if (!mv) break;
      last = applyMove(last, mv);
    }
    const lastFen = toFen(last);
    const res = await engine.analyze(lastFen, 12, 1200);
    const turn = parseFen(lastFen).turn;
    const whitePov = turn === WHITE ? res.score : -res.score;
    coachSay(
      `Faylda ${games.length} partiya bor. Birinchisi: ${first.tags.White ?? 'Oq'} — ${first.tags.Black ?? 'Qora'}, ` +
        `${replay.moves.length} yurish, natija ${first.tags.Result ?? 'noma’lum'}. ` +
        `Yakuniy pozitsiya bahosi ${fmtScore(whitePov)}, eng kuchli davom — ${res.move ?? 'yurish yo‘q'} ` +
        `(chuqurlik ${res.depth}). Uni taxtada ko‘rsatdim.`,
    );
    if (res.move) {
      const parsed = parseMove(parseFen(lastFen), res.move);
      if (parsed) onArrow({ from: parsed.from, to: parsed.to });
    }
  };

  const readFile = async (file: File) => {
    const id = nextId();
    if (file.type.startsWith('image/')) {
      const url = await shrinkImage(file);
      setAttachments((prev) => [...prev, { id, kind: 'image', name: file.name, url }]);
      return;
    }
    if (file.type.startsWith('video/')) {
      const url = URL.createObjectURL(file);
      const frames = await extractFrames(url);
      setAttachments((prev) => [...prev, { id, kind: 'video', name: file.name, url, frames }]);
      return;
    }
    const text = await file.text();
    setAttachments((prev) => [...prev, { id, kind: 'file', name: file.name, text }]);
  };

  const send = async (raw?: string) => {
    const text = (raw ?? input).trim();
    if (!text && !attachments.length) return;
    if (busy) return;
    const atts = attachments;
    setInput('');
    setAttachments([]);
    push({ role: 'user', text, attachments: atts });
    setBusy(true);
    try {
      const pdn = atts.find((a) => a.kind === 'file');
      const media = atts.filter((a) => a.kind === 'image' || a.kind === 'video');
      const pastedPdn = /\[Event\s|\[GameType\s|^\s*W:[WKBw]/m.test(text);

      if (pdn?.text) {
        await analysePdn(pdn.text);
      } else if (pastedPdn) {
        await analysePdn(text);
      } else if (media.length) {
        if (!llm) {
          // be explicit: nothing was looked at
          coachSay(
            'Bu rasm/video tahlil qilinmadi: AI serverga ulanmagan va lokal dvigatel rasm ichidagi taxtani ' +
              'o‘qiy olmaydi. PDN matn/fayl yoki FEN yuborsangiz, uni darhol tekshiraman.',
          );
        } else {
          const failure = await askLlm(text, atts);
          if (failure) coachSay(failureText(failure));
        }
      } else {
        const reply = await coachReply(text, ctx);
        if (reply.text) coachSay(reply.text);
        if (reply.arrow) onArrow(reply.arrow);
      }
    } catch (err) {
      coachSay(`Xatolik: ${String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="coach-drawer" role="dialog" aria-label="Ustoz AI chat">
        <div className="coach-head">
          <div>
            <b>Ustoz AI</b>
            <span className={`dot ${llm ? 'on' : ''}`} />
            <span className="tiny muted">
              {llm
                ? `${direct ? 'ilova ichida · ' : ''}${provider ?? 'model'} · ${model ?? 'ulangan'}`
                : 'lokal dvigatel'}
            </span>
          </div>
          <button className="btn btn-mini" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="coach-msgs" ref={listRef}>
          {messages.map((m) => (
            <div key={m.id} className={`msg ${m.role}`}>
              {m.attachments?.length ? (
                <div className="msg-atts">
                  {m.attachments.map((a) =>
                    a.kind === 'image' && a.url ? (
                      <img key={a.id} src={a.url} alt={a.name} />
                    ) : a.kind === 'video' && a.url ? (
                      <video key={a.id} src={a.url} controls />
                    ) : (
                      <span key={a.id} className="chip">
                        {a.name}
                      </span>
                    ),
                  )}
                </div>
              ) : null}
              {m.text ? <p>{m.text}</p> : null}
            </div>
          ))}
          {busy ? <div className="msg coach"><p className="muted">O‘ylayapti…</p></div> : null}
        </div>

        {attachments.length ? (
          <div className="attach-row">
            {attachments.map((a) => (
              <div key={a.id} className="thumb">
                {a.kind === 'image' && a.url ? <img src={a.url} alt={a.name} /> : null}
                {a.kind === 'video' && a.frames?.[0] ? <img src={a.frames[0]} alt={a.name} /> : null}
                {a.kind === 'file' ? <span className="tiny">{a.name}</span> : null}
                <button onClick={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}>×</button>
              </div>
            ))}
          </div>
        ) : null}

        {!llm ? (
          <details className="coach-setup">
            <summary>AI hozircha javob bermayapti — nima qilish kerak?</summary>
            <ol>
              <li>
                Serverda <code>GEMINI_API_KEY</code> qo‘yilganini tekshiring (Vercel → Settings → Environment
                Variables yoki dev uchun <code>.env</code>).
              </li>
              <li>O‘zgarishdan keyin loyihani qayta deploy qiling (dev serverni qayta ishga tushiring).</li>
              <li>
                <code>.exe</code> uchun: ilova yonidagi <code>.env</code> yoki yig‘ishdagi{' '}
                <code>COACH_API</code> manzili to‘g‘riligini tekshiring.
              </li>
            </ol>
            <p className="tiny muted" style={{ margin: 0 }}>
              Kalitsiz ham matn, PDN va FEN tahlili ishlaydi — faqat rasm/video o‘qilmaydi.
            </p>
          </details>
        ) : null}

        {messages.length <= 1 ? (
          <div className="coach-quick">
            {QUICK.map((q) => (
              <button key={q} className="chip" onClick={() => send(q)}>
                {q}
              </button>
            ))}
          </div>
        ) : null}

        <div className="coach-input">
          <button className="btn btn-mini" title="Rasm, video yoki PDN" onClick={() => fileRef.current?.click()}>
            +
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/*,.pdn,.txt,.md,.json"
            style={{ display: 'none' }}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void readFile(file);
              e.target.value = '';
            }}
          />
          <input
            type="text"
            placeholder="Savol yozing yoki fayl yuklang…"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void send();
            }}
          />
          <button className="btn btn-primary btn-mini" onClick={() => void send()} disabled={busy}>
            Yuborish
          </button>
        </div>
      </div>
    </>
  );
}

function failureText(res: ChatResult): string {
  switch (res.code) {
    case 'busy':
      return res.message ?? 'AI Ustoz hozir band, birozdan so‘ng qayta urinib ko‘ring.';
    case 'no-key':
      return (
        'AI Ustoz hozircha javob bera olmaydi: serverda model kaliti sozlanmagan. ' +
        'Matn, PDN va FEN tahlili lokal dvigatelda ishlayveradi.'
      );
    case 'too-large':
      return 'Rasm juda katta. Kichikroq rasm yoki ekran parchasini yuboring.';
    case 'network':
      return 'Serverga ulanib bo‘lmadi. Internetni tekshirib, qayta urinib ko‘ring.';
    default:
      return `Model javob bermadi${res.message ? ` (${res.message})` : ''}. Birozdan so‘ng qayta urinib ko‘ring.`;
  }
}

/** Keeps uploads small enough for the serverless body limit (~4.5 MB). */
async function shrinkImage(file: File, max = 1280): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('image'));
      el.src = dataUrl;
    });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    if (scale === 1 && dataUrl.length < 900_000) return dataUrl;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const g = canvas.getContext('2d');
    if (!g) return dataUrl;
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.82);
  } catch {
    return dataUrl;
  }
}

/** Grabs a few frames from a video so a vision model can look at the game. */
async function extractFrames(url: string): Promise<string[]> {
  const video = document.createElement('video');
  video.src = url;
  video.muted = true;
  await new Promise<void>((resolve) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => resolve();
  });
  const frames: string[] = [];
  const stops = [0.15, 0.45, 0.75];
  const duration = Number.isFinite(video.duration) ? video.duration : 0;
  if (!duration) return frames;
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(720, video.videoWidth || 720);
  canvas.height = canvas.width;
  const g = canvas.getContext('2d');
  for (const stop of stops) {
    video.currentTime = duration * stop;
    await new Promise<void>((resolve) => {
      video.onseeked = () => resolve();
      setTimeout(resolve, 800);
    });
    if (g) {
      g.drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push(canvas.toDataURL('image/jpeg', 0.7));
    }
  }
  return frames;
}
