import { useCallback, useEffect, useState } from 'react';
import { Panel } from './Panel';
import { cachePromoCodes } from '../lib/account';

interface CodeRow {
  code: string;
  kind: 'pro' | 'discount';
  days: number | null;
  percent: number | null;
  maxUses: number;
  used: number;
  expiresAt: string | null;
  active: boolean;
  createdBy: string | null;
  createdAt: string;
}

type Note = { ok: boolean; text: string } | null;

export interface TournamentRow {
  id: string;
  name: string;
  startsAt: string;
  endsAt: string;
  durationMin: number;
  prizeElo: number;
  prizeTitle: string | null;
  finishedAt: string | null;
}

/** `datetime-local` uchun mahalliy vaqt (YYYY-MM-DDTHH:mm). */
function toLocalInput(ms: number): string {
  const date = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
}

export interface FeedbackRow {
  id: number;
  createdAt: string;
  text: string;
  contact: string | null;
  app: string | null;
  tgUser: string | null;
}

function initData(): string {
  try {
    return (window as unknown as { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp
      ?.initData ?? '';
  } catch {
    return '';
  }
}

async function adminCall(payload: Record<string, unknown>): Promise<{
  ok: boolean;
  codes?: CodeRow[];
  code?: CodeRow;
  message?: string;
  storeReady?: boolean;
  dbError?: string | null;
  envInfo?: { url: boolean; token: boolean };
  tursoKeys?: string[];
  v?: string;
  items?: FeedbackRow[];
  tournaments?: TournamentRow[];
  tournament?: TournamentRow;
}> {
  try {
    const res = await fetch('/api/admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, initData: initData() }),
    });
    const data = (await res.json().catch(() => null)) as
      | {
          ok?: boolean;
          codes?: CodeRow[];
          code?: CodeRow;
          message?: string;
          storeReady?: boolean;
          dbError?: string | null;
          envInfo?: { url: boolean; token: boolean };
          tursoKeys?: string[];
          items?: FeedbackRow[];
          tournaments?: TournamentRow[];
          tournament?: TournamentRow;
        }
      | null;
    if (!res.ok || !data?.ok) {
      return { ok: false, message: data?.message ?? 'Panel javob bermadi. Admin hisobida oching.' };
    }
    return {
      ok: true,
      codes: data.codes,
      code: data.code,
      message: data.message,
      storeReady: data.storeReady,
      dbError: data.dbError,
      envInfo: data.envInfo,
      tursoKeys: data.tursoKeys,
      items: data.items,
      tournaments: data.tournaments,
      tournament: data.tournament,
    };
  } catch {
    return { ok: false, message: 'Serverga ulanib bo‘lmadi.' };
  }
}

const codeState = (row: CodeRow): string => {
  if (!row.active) return 'o‘chirilgan';
  if (row.expiresAt && Date.parse(row.expiresAt) <= Date.now()) return 'muddati tugagan';
  if (row.maxUses > 0 && row.used >= row.maxUses) return 'ishlatilib bo‘lingan';
  return 'ishlaydi';
};

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('uz-UZ', { year: 'numeric', month: '2-digit', day: '2-digit' }) : '—';

/** Admin panel: promokod yaratish, o'chirish va ro'yxat. */
export function Admin({ onClose, onCombos, onReels }: { onClose: () => void; onCombos: () => void; onReels: () => void }) {
  const [rows, setRows] = useState<CodeRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const [storeReady, setStoreReady] = useState<boolean | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);
  const [envInfo, setEnvInfo] = useState<{ url: boolean; token: boolean } | null>(null);
  const [tursoKeys, setTursoKeys] = useState<string[]>([]);
  const [feedbacks, setFeedbacks] = useState<FeedbackRow[]>([]);

  const [kind, setKind] = useState<'pro' | 'discount'>('pro');
  const [days, setDays] = useState('30');
  const [percent, setPercent] = useState('20');
  const [maxUses, setMaxUses] = useState('100');
  const [expiresInDays, setExpiresInDays] = useState('30');
  const [customCode, setCustomCode] = useState('');
  const [quickTarget, setQuickTarget] = useState('');
  const [quickAmount, setQuickAmount] = useState('100');
  const [quickDays, setQuickDays] = useState('30');
  const [quickBusy, setQuickBusy] = useState<'coins' | 'premium' | null>(null);
  const [quickNote, setQuickNote] = useState<Note>(null);
  const [tournaments, setTournaments] = useState<TournamentRow[]>([]);
  const [tName, setTName] = useState('ShashkiPro Arena');
  const [tStart, setTStart] = useState(() => toLocalInput(Date.now() + 3_600_000));
  const [tDuration, setTDuration] = useState('60');
  const [tPrize, setTPrize] = useState('50');
  const [tTitle, setTTitle] = useState('Hafta Chempioni');

  const reload = useCallback(async () => {
    const res = await adminCall({ action: 'list' });
    if (res.ok && res.codes) {
      setRows(res.codes);
      cachePromoCodes(res.codes as never);
    }
    if (typeof res.storeReady === 'boolean') setStoreReady(res.storeReady);
    setDbError(res.dbError ?? null);
    setEnvInfo(res.envInfo ?? null);
    setTursoKeys(res.tursoKeys ?? []);
    if (!res.ok) setNote({ ok: false, text: res.message ?? 'Ro‘yxat yuklanmadi.' });
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const loadFeedback = useCallback(async () => {
    const res = await adminCall({ action: 'feedback' });
    if (res.ok && res.items) setFeedbacks(res.items);
  }, []);

  useEffect(() => {
    void loadFeedback();
  }, [loadFeedback]);

  const loadTournaments = useCallback(async () => {
    const res = await adminCall({ action: 'tournaments' });
    if (res.ok) setTournaments(res.tournaments ?? []);
  }, []);

  useEffect(() => {
    void loadTournaments();
  }, [loadTournaments]);

  const quickGrant = async (kind: 'coins' | 'premium') => {
    if (quickBusy) return;
    setQuickNote(null);
    const target = quickTarget.trim();
    if (!target) {
      setQuickNote({ ok: false, text: 'Telegram ID yoki @username kiriting.' });
      return;
    }
    setQuickBusy(kind);
    const res = await adminCall(
      kind === 'coins'
        ? { action: 'quick-grant-coins', target, amount: Number(quickAmount) }
        : { action: 'quick-grant-premium', target, days: Number(quickDays) },
    );
    setQuickBusy(null);
    if (!res.ok) {
      setQuickNote({ ok: false, text: res.message ?? 'Amal bajarilmadi.' });
      return;
    }
    setQuickNote({ ok: true, text: res.message ?? 'Bajarildi.' });
  };

  const createTournament = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    const res = await adminCall({
      action: 'tournament-create',
      name: tName,
      startsAt: new Date(tStart).toISOString(),
      durationMin: Number(tDuration),
      prizeElo: Number(tPrize),
      prizeTitle: tTitle,
    });
    setBusy(false);
    if (!res.ok) {
      setNote({ ok: false, text: res.message ?? 'Turnir yaratilmadi.' });
      return;
    }
    setNote({ ok: true, text: `Turnir yaratildi: ${res.tournament?.name ?? tName}` });
    await loadTournaments();
  };

  const create = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    const res = await adminCall({
      action: 'create',
      kind,
      days: Number(days),
      percent: Number(percent),
      maxUses: Number(maxUses),
      expiresInDays: Number(expiresInDays),
      code: customCode.trim(),
    });
    setBusy(false);
    if (!res.ok) {
      setNote({ ok: false, text: res.message ?? 'Kod yaratilmadi.' });
      return;
    }
    setCustomCode('');
    setNote({ ok: true, text: `Kod yaratildi: ${res.code?.code ?? ''}` });
    await reload();
  };

  const toggle = async (row: CodeRow) => {
    const res = await adminCall({ action: 'toggle', code: row.code, active: !row.active });
    if (!res.ok) setNote({ ok: false, text: res.message ?? 'O‘zgartirilmadi.' });
    await reload();
  };

  const remove = async (row: CodeRow) => {
    const res = await adminCall({ action: 'delete', code: row.code });
    if (!res.ok) setNote({ ok: false, text: res.message ?? 'O‘chirilmadi.' });
    await reload();
  };

  return (
    <Panel title="ADMIN PANEL" onClose={onClose} wide>
      {storeReady !== null ? (
        <div className="acct-msg" style={{ background: storeReady ? '#d4edda' : '#fff3cd', color: storeReady ? '#155724' : '#856404', border: storeReady ? '1px solid #c3e6cb' : '1px solid #ffeeba' }}>
          {storeReady ? 'Baza holati: Ulangan ✅' : `Ulanmagan ❌ (${dbError || 'TURSO_DATABASE_URL yoki TURSO_AUTH_TOKEN yo‘q'}) — env: url=${envInfo?.url}, token=${envInfo?.token}; keys: ${tursoKeys.join(',') || 'none'}`}
        </div>
      ) : null}
      <div className="row" style={{ marginBottom: 10 }}>
        <button className="btn btn-mini" onClick={onCombos}>
          📋 Kombinatsion o‘yinlar
        </button>
        <button className="btn btn-mini btn-primary" onClick={onReels}>
          🎬 Gold Reels Yasash
        </button>
      </div>
      <div className="acct-sec">
        <h4>⚡ Tezkor berish (Quick Grant)</h4>
        <div className="admin-grid">
          <label className="admin-field" style={{ gridColumn: '1 / -1' }}>
            <span className="tiny muted">Foydalanuvchi Telegram ID yoki @username</span>
            <input
              className="acct-input"
              placeholder="Masalan: 6438145042 yoki @username"
              value={quickTarget}
              maxLength={40}
              onChange={(e) => setQuickTarget(e.target.value)}
            />
          </label>
          <label className="admin-field">
            <span className="tiny muted">Valyuta miqdori</span>
            <input
              className="acct-input"
              inputMode="numeric"
              placeholder="100"
              value={quickAmount}
              onChange={(e) => setQuickAmount(e.target.value.replace(/\D/g, ''))}
            />
          </label>
          <div className="admin-field" style={{ justifyContent: 'flex-end' }}>
            <span className="tiny muted">&nbsp;</span>
            <button
              className="btn btn-primary"
              onClick={() => void quickGrant('coins')}
              disabled={quickBusy !== null}
            >
              {quickBusy === 'coins' ? 'Qo‘shilmoqda…' : 'Valyuta qo‘shish'}
            </button>
          </div>
          <label className="admin-field">
            <span className="tiny muted">Premium muddati (kun)</span>
            <input
              className="acct-input"
              inputMode="numeric"
              placeholder="30"
              value={quickDays}
              onChange={(e) => setQuickDays(e.target.value.replace(/\D/g, ''))}
            />
          </label>
          <div className="admin-field" style={{ justifyContent: 'flex-end' }}>
            <span className="tiny muted">&nbsp;</span>
            <button
              className="btn btn-primary"
              onClick={() => void quickGrant('premium')}
              disabled={quickBusy !== null}
            >
              {quickBusy === 'premium' ? 'Berilmoqda…' : 'Premium berish'}
            </button>
          </div>
        </div>
        {quickNote ? <span className={`acct-msg ${quickNote.ok ? 'ok' : 'bad'}`}>{quickNote.text}</span> : null}
        <p className="tiny muted" style={{ margin: 0 }}>
          Profilga kirmasdan bir zumda valyuta yoki PREMIUM beriladi. Foydalanuvchi ilovasi keyingi sinxronizatsiyada
          oladi.
        </p>
      </div>

      <div className="acct-sec">
        <h4>🏟 Turnir yaratish ({tournaments.length})</h4>
        <div className="admin-grid">
          <label className="admin-field">
            <span className="tiny muted">Nomi</span>
            <input
              className="acct-input"
              value={tName}
              maxLength={80}
              onChange={(e) => setTName(e.target.value)}
            />
          </label>
          <label className="admin-field">
            <span className="tiny muted">Boshlanish vaqti</span>
            <input
              className="acct-input"
              type="datetime-local"
              value={tStart}
              onChange={(e) => setTStart(e.target.value)}
            />
          </label>
          <label className="admin-field">
            <span className="tiny muted">Davomiyligi, daqiqa</span>
            <input
              className="acct-input"
              inputMode="numeric"
              value={tDuration}
              onChange={(e) => setTDuration(e.target.value.replace(/\D/g, ''))}
            />
          </label>
          <label className="admin-field">
            <span className="tiny muted">Mukofot ELO (1-o‘rin)</span>
            <input
              className="acct-input"
              inputMode="numeric"
              value={tPrize}
              onChange={(e) => setTPrize(e.target.value.replace(/\D/g, ''))}
            />
          </label>
          <label className="admin-field">
            <span className="tiny muted">Mukofot unvoni (nishon)</span>
            <input
              className="acct-input"
              value={tTitle}
              maxLength={40}
              onChange={(e) => setTTitle(e.target.value)}
            />
          </label>
        </div>
        <div className="row">
          <button className="btn btn-primary" onClick={() => void createTournament()} disabled={busy}>
            {busy ? 'Yaratilmoqda…' : 'Turnir yaratish'}
          </button>
          <button className="btn btn-mini" onClick={() => void loadTournaments()}>
            Yangilash
          </button>
        </div>
        <div className="admin-list" style={{ marginTop: 10 }}>
          {tournaments.map((row) => (
            <div className="admin-row" key={row.id}>
              <div className="admin-row-main">
                <b>{row.name}</b>
                <span className="tiny muted">
                  {new Date(row.startsAt).toLocaleString('uz-UZ', {
                    day: '2-digit',
                    month: '2-digit',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}{' '}
                  · {row.durationMin} daq · +{row.prizeElo} ELO · {row.finishedAt ? 'tugagan' : 'reja'}
                </span>
              </div>
            </div>
          ))}
        </div>
        <p className="tiny muted">Har yakshanba 21:00 (Toshkent) da «Hafta Chempioni Kubogi» o‘zi yaratiladi.</p>
      </div>

      <div className="acct-sec">
        <h4>Yangi promokod</h4>
        <div className="admin-tabs">
          <button className={`btn btn-mini ${kind === 'pro' ? 'btn-primary' : ''}`} onClick={() => setKind('pro')}>
            PREMIUM kun
          </button>
          <button
            className={`btn btn-mini ${kind === 'discount' ? 'btn-primary' : ''}`}
            onClick={() => setKind('discount')}
          >
            Chegirma %
          </button>
        </div>
        <div className="admin-grid">
          {kind === 'pro' ? (
            <label className="admin-field">
              <span className="tiny muted">Necha kun</span>
              <input
                className="acct-input"
                inputMode="numeric"
                value={days}
                onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))}
              />
            </label>
          ) : (
            <label className="admin-field">
              <span className="tiny muted">Chegirma (%)</span>
              <input
                className="acct-input"
                inputMode="numeric"
                value={percent}
                onChange={(e) => setPercent(e.target.value.replace(/\D/g, ''))}
              />
            </label>
          )}
          <label className="admin-field">
            <span className="tiny muted">Necha marta ishlaydi (0 = cheksiz)</span>
            <input
              className="acct-input"
              inputMode="numeric"
              value={maxUses}
              onChange={(e) => setMaxUses(e.target.value.replace(/\D/g, ''))}
            />
          </label>
          <label className="admin-field">
            <span className="tiny muted">Muddat, kun (0 = muddatsiz)</span>
            <input
              className="acct-input"
              inputMode="numeric"
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(e.target.value.replace(/\D/g, ''))}
            />
          </label>
          <label className="admin-field">
            <span className="tiny muted">Kod (bo‘sh = o‘zi yaratadi)</span>
            <input
              className="acct-input"
              placeholder="MASALAN: SALOM2026"
              value={customCode}
              maxLength={24}
              onChange={(e) => setCustomCode(e.target.value.toUpperCase())}
            />
          </label>
        </div>
        <div className="row">
          <button className="btn btn-primary" onClick={() => void create()} disabled={busy}>
            {busy ? 'Yaratilmoqda…' : 'Kod yaratish'}
          </button>
        </div>
        {note ? <span className={`acct-msg ${note.ok ? 'ok' : 'bad'}`}>{note.text}</span> : null}
      </div>

      <div className="acct-sec">
        <h4>Kodlar ({rows.length})</h4>
        {rows.length === 0 ? <span className="tiny muted">Hozircha kod yo‘q.</span> : null}
        <div className="admin-list">
          {rows.map((row) => (
            <div className="admin-row" key={row.code}>
              <div className="admin-row-main">
                <b>{row.code}</b>
                <span className="tiny muted">
                  {row.kind === 'pro' ? `PREMIUM ${row.days} kun` : `Chegirma ${row.percent}%`} ·{' '}
                  {row.maxUses > 0 ? `${row.used}/${row.maxUses}` : `${row.used}/cheksiz`} ·{' '}
                  {row.expiresAt ? `gacha ${fmtDate(row.expiresAt)}` : 'muddatsiz'} · {codeState(row)}
                </span>
              </div>
              <div className="admin-row-actions">
                <button className="btn btn-mini danger" onClick={() => void remove(row)}>
                  O‘chirish
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="acct-sec">
        <h4>Izohlar ({feedbacks.length})</h4>
        <div className="row" style={{ marginBottom: 8 }}>
          <button className="btn btn-mini" onClick={() => void loadFeedback()}>
            Yangilash
          </button>
        </div>
        {feedbacks.length === 0 ? <span className="tiny muted">Hozircha izoh yo‘q.</span> : null}
        <div className="admin-list">
          {feedbacks.map((f) => (
            <div className="admin-row" key={f.id}>
              <div className="admin-row-main">
                <b>{f.text}</b>
                <span className="tiny muted">
                  {f.tgUser ?? 'Mehmon'} · {fmtDate(f.createdAt)}
                  {f.contact ? ` · ${f.contact}` : ''}
                  {f.app ? ` · ${f.app}` : ''}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <span className="tiny muted">
        Panel faqat admin Telegram id'siga ochiladi. Kodlar bazada saqlanadi (TURSO_*).
      </span>
    </Panel>
  );
}
