/**
 * Hamyon (tangalar, PREMIUM, promokodlar) va streak holatini server bilan
 * sinxronlash. Shu sababli telefon va noutbukda bir xil Telegram akkaunt
 * bir xil balans, PREMIUM va streak ko'rsatadi.
 *
 * Oqim:
 *   • Lokal o'zgarish (o'yin, do'kon, promo) → 1.2 sekunddan keyin serverga
 *     yuboriladi (`clientTs` = o'zgarish vaqti).
 *   • Har 15 sekundda va ilova ko'rinishga kelganda serverdan so'nggi holat
 *     olinadi.
 *   • Server oxirgi zarbani saqlaydi; eskiroq `clientTs` qaytarilmaydi.
 *   • Lokal PREMIUM (masalan, oflayn promokod) serverdan yuqori bo'lsa,
 *     u serverga yuboriladi — yo'qolmaydi.
 */
import { applyServerWallet, getWallet, onWalletChange, telegramInitData } from './account';
import { applyServerStreak, getStreak, onStreakChange } from './streak';

interface ServerState {
  coins: number;
  earned: number;
  spent: number;
  proUntil: number;
  codes: string[];
  streakLast: string;
  streak: number;
  streakBest: number;
  clientTs: number;
}

const REMOTE = typeof __COACH_API__ === 'string' && __COACH_API__ ? __COACH_API__.replace(/\/+$/, '') : null;
const LOCAL_DEV = typeof location !== 'undefined' && location.port === '5173';
const API_BASE = REMOTE && !LOCAL_DEV ? REMOTE.replace(/\/(api\/coach|coach|api)\/?$/, '') : '';

let started = false;
let applying = false;
let dirty = false;
let localTs = 0;
let inFlight = false;
let pushTimer: number | null = null;

function buildState(ts: number) {
  const w = getWallet();
  const s = getStreak();
  return {
    coins: w.coins,
    earned: w.earned,
    spent: w.spent,
    proUntil: w.proUntil ?? 0,
    codes: w.codes,
    streakLast: s.last,
    streak: s.streak,
    streakBest: s.best,
    clientTs: ts,
  };
}

async function syncRequest(ts: number): Promise<ServerState | null> {
  const initData = telegramInitData();
  if (!initData) return null;
  try {
    const res = await fetch(`${API_BASE}/api/wallet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sync', initData, state: buildState(ts) }),
    });
    const data = (await res.json().catch(() => null)) as { ok?: boolean; state?: ServerState } | null;
    return data?.ok && data.state ? data.state : null;
  } catch {
    return null;
  }
}

function applyServer(server: ServerState) {
  applying = true;
  try {
    const before = getWallet();
    const mergedCodes = [...new Set([...(before.codes ?? []), ...(server.codes ?? [])])].slice(0, 200);
    applyServerWallet({
      coins: server.coins,
      earned: server.earned,
      spent: server.spent,
      proUntil: Math.max(before.proUntil ?? 0, server.proUntil ?? 0),
      codes: mergedCodes,
    });
    const streakLocalAhead = applyServerStreak({
      last: server.streakLast ?? '',
      streak: server.streak ?? 0,
      best: server.streakBest ?? 0,
    });
    const proLocalAhead = (before.proUntil ?? 0) > (server.proUntil ?? 0);
    const codesLocalAhead = (before.codes ?? []).some((code) => !(server.codes ?? []).includes(code));
    if (proLocalAhead || codesLocalAhead || streakLocalAhead) {
      // Lokal holat serverdan oldinda: keyingi yuborishda serverga o'tadi.
      dirty = true;
      localTs = Math.max(Date.now(), localTs + 1, (server.clientTs ?? 0) + 1);
    } else {
      dirty = false;
      localTs = Math.max(localTs, server.clientTs ?? 0);
    }
  } finally {
    applying = false;
  }
  if (dirty) schedulePush();
}

function schedulePush() {
  if (pushTimer !== null) return;
  pushTimer = window.setTimeout(() => {
    pushTimer = null;
    void flush(true);
  }, 1200);
}

/**
 * `push = true` — lokal o'zgarishni serverga yuborish (yangi `clientTs`).
 * `push = false` — serverdan so'nggi holatni olish (eski `clientTs` bilan).
 */
async function flush(push: boolean) {
  if (inFlight) {
    if (push) schedulePush();
    return;
  }
  if (!telegramInitData()) return;
  // Yuborilishi kutilayotgan lokal o'zgarish bo'lsa, avval o'sha ketadi.
  if (!push && dirty) return;
  inFlight = true;
  let ts = localTs;
  if (push) {
    ts = Math.max(Date.now(), localTs + 1);
    localTs = ts;
    dirty = false;
  }
  const server = await syncRequest(ts);
  inFlight = false;
  // So'rov ketayotganda yangi lokal o'zgarish bo'lsa, eski javobni qo'llamaymiz.
  if (push && localTs !== ts) {
    dirty = true;
    schedulePush();
    return;
  }
  if (server) applyServer(server);
  else if (push) {
    // Tarmoq xatosi: keyinroq yana urinamiz.
    dirty = true;
    schedulePush();
  }
}

function markDirty() {
  if (applying) return;
  dirty = true;
  localTs = Math.max(Date.now(), localTs + 1);
  schedulePush();
}

/** Ilova ishga tushganda bir marta chaqiriladi. */
export function startWalletSync() {
  if (started || typeof window === 'undefined') return;
  started = true;
  if (!telegramInitData()) return;
  onWalletChange(() => markDirty());
  onStreakChange(() => markDirty());

  const pull = () => {
    void flush(false);
  };
  void flush(false);
  window.setInterval(pull, 15_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pull();
  });
}
