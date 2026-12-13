/**
 * O‘yin ovozi va vibratsiya.
 *
 * Ovoz WebAudio bilan sintez qilinadi — audio fayl kerak emas. Vibratsiya
 * Telegram `HapticFeedback` orqali ishlaydi (Mini App ichida).
 */

const KEY = 'shashki.sound.v1';

export function soundOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== '0';
  } catch {
    return true;
  }
}

export function setSoundOn(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* xotira yopiq — muhim emas */
  }
}

let ctx: AudioContext | null = null;

/** Umumiy AudioContext (har tovush uchun yangi ochilmaydi). */
function audio(): AudioContext | null {
  if (!soundOn()) return null;
  try {
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!ctx || ctx.state === 'closed') ctx = new Ctx();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/** Qisqa ohang: `delay` sekunddan keyin boshlanadi. */
function tone(
  freq: number,
  delay: number,
  dur: number,
  type: OscillatorType = 'triangle',
  level = 0.06,
): void {
  const ac = audio();
  if (!ac) return;
  try {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    const at = ac.currentTime + delay;
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(level, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    osc.connect(gain).connect(ac.destination);
    osc.start(at);
    osc.stop(at + dur + 0.02);
  } catch {
    /* audio mavjud emas */
  }
}

/** Navbat sizga o‘tganda eshitiladigan yengil signal. */
export function playClick(): void {
  tone(660, 0, 0.09, 'triangle', 0.05);
}

/** Dona surilganda: yumshoq yog‘och tovushi. */
export function playMove(): void {
  tone(196, 0, 0.09, 'triangle', 0.05);
  tone(92, 0, 0.07, 'sine', 0.04);
}

/** Dona urilganda: ikki qisqa zarb. */
export function playCapture(): void {
  tone(156, 0, 0.07, 'square', 0.05);
  tone(104, 0.06, 0.1, 'triangle', 0.05);
}

/** Damkaga chiqqanda: ko‘tariluvchi signal. */
export function playCrown(): void {
  tone(523, 0, 0.09, 'triangle', 0.06);
  tone(784, 0.09, 0.14, 'triangle', 0.06);
}

/** G‘alaba: uch nota yuqoriga. */
export function playWin(): void {
  tone(523, 0, 0.12);
  tone(659, 0.12, 0.12);
  tone(784, 0.24, 0.22);
}

/** Mag‘lubiyat: uch nota pastga. */
export function playLose(): void {
  tone(392, 0, 0.14);
  tone(311, 0.14, 0.14);
  tone(233, 0.28, 0.26);
}

/* --- Vibratsiya (Telegram HapticFeedback) --------------------------------- */

type Impact = 'light' | 'medium' | 'heavy' | 'rigid' | 'soft';
type Notify = 'error' | 'success' | 'warning';

function haptics(): { impactOccurred?: (s: Impact) => void; notificationOccurred?: (t: Notify) => void } | null {
  try {
    const tg = (window as unknown as {
      Telegram?: { WebApp?: { HapticFeedback?: Record<string, unknown> } };
    }).Telegram?.WebApp;
    return (tg?.HapticFeedback as ReturnType<typeof haptics>) ?? null;
  } catch {
    return null;
  }
}

/** Yengil zarba: yurish, urish, damka. */
export function haptic(kind: Impact = 'light'): void {
  try {
    haptics()?.impactOccurred?.(kind);
  } catch {
    /* vibratsiya yo‘q */
  }
}

/** Natija vibratsiyasi: g‘alaba / mag‘lubiyat / ogohlantirish. */
export function hapticNotify(type: Notify = 'success'): void {
  try {
    haptics()?.notificationOccurred?.(type);
  } catch {
    /* vibratsiya yo‘q */
  }
}
