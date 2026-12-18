/**
 * Tuzoqli debyutlar (Opening Traps) — adminlar uchun JSON eksporti.
 *
 * Har bir tuzoq 1-yurishdan boshlab o'ynaladi va quyidagi tuzilma bilan
 * eksport qilinadi:
 *   { id, type: 'TRAP', name, winnerSide, hookText, blunderMoveIndex,
 *     quizMoveIndex, quizPrompt,
 *     ttsScript: { introHook, quizQuestion, outroLesson },
 *     moves: [{ from, to, captured, notation, tag, comment, voiceText }],
 *     outroLesson }
 *
 * Indekslar (`blunderMoveIndex`, `quizMoveIndex`) — `moves` massividagi
 * 0 dan boshlanadigan indekslar. `blunderMoveIndex` — raqibning xato yurishi
 * (BLUNDER), `quizMoveIndex` — tomoshabin topishi kerak bo'lgan hal qiluvchi
 * zarba (TRAP_STRIKE).
 *
 * TTS matnlari `format_for_uzbek_tts()` orqali o'tadi: apostroflar yagona
 * `‘` ga keltiriladi, shashka kataklari va sonlar so'z bilan yoziladi.
 */
import { buildMovesExport } from './_puzzleExport.js';

/** Boshlang'ich rus shashkasi pozitsiyasi (oq yuradi). */
export const START_FEN =
  'W:Wa1,Wc1,We1,Wg1,Wb2,Wd2,Wf2,Wh2,Wa3,Wc3,We3,Wg3:Bb6,Bd6,Bf6,Bh6,Ba7,Bc7,Be7,Bg7,Bb8,Bd8,Bf8,Bh8';

const FILE_WORDS = {
  a: 'a',
  b: 'be',
  c: 'se',
  d: 'de',
  e: 'ye',
  f: 'ef',
  g: 'je',
  h: 'ash',
};

const RANK_WORDS = ['', 'bir', 'ikki', 'uch', 'to‘rt', 'besh', 'olti', 'yetti', 'sakkiz'];

const ONES = ['nol', 'bir', 'ikki', 'uch', 'to‘rt', 'besh', 'olti', 'yetti', 'sakkiz', 'to‘qqiz'];
const TENS = ['', '', 'yigirma', 'o‘ttiz', 'qirq', 'ellik', 'oltmish', 'yetmish', 'sakson', 'to‘qson'];

function squareWords(sq) {
  return `${FILE_WORDS[sq[0].toLowerCase()]} ${RANK_WORDS[Number(sq[1])] ?? ''}`.trim();
}

/** 0..999 ni o'zbekcha so'z bilan yozadi. */
export function numberToUzbekWords(value) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n) || n < 0 || n > 999) return String(value);
  if (n === 0) return ONES[0];
  const parts = [];
  const hundreds = Math.floor(n / 100);
  const tens = Math.floor((n % 100) / 10);
  const ones = n % 10;
  if (hundreds) parts.push(hundreds === 1 ? 'yuz' : `${ONES[hundreds]} yuz`);
  if (tens) parts.push(TENS[tens]);
  if (ones) parts.push(ONES[ones]);
  return parts.join(' ');
}

/**
 * TTS uchun matnni sof o'zbekcha talaffuzga moslashtiradi (Anti-Accent).
 *
 *   format_for_uzbek_tts("c3-d4")            -> "se uchdan de to‘rtga"
 *   format_for_uzbek_tts("b6:d4:f2")         -> "be oltidan de to‘rt va ef ikkini urib o‘tamiz"
 *   format_for_uzbek_tts("5 ta dona")        -> "beshta dona"
 *   format_for_uzbek_tts("6 yurishda")       -> "olti yurishda"
 *   format_for_uzbek_tts("o'yinga g'olib")   -> "o‘yinga g‘olib"
 */
export function format_for_uzbek_tts(text) {
  let out = String(text ?? '');

  // 1. Barcha apostrof turlarini yagona standart o‘zbekcha ‘ ga o‘tkazamiz.
  out = out.replace(/[’‘ʻʼʹ'`´′]/g, '‘');

  // 2. Yurish yozuvlari: c3-d4 -> se uchdan de to‘rtga,
  //    b6:d4:f2 -> be oltidan de to‘rt va ef ikkini urib o‘tamiz.
  out = out.replace(
    /(?<![a-z0-9])([a-h][1-8])(?:\s*([-x:–—])\s*([a-h][1-8]))+(?![a-z0-9])/gi,
    (match) => {
      const squares = match.toLowerCase().match(/[a-h][1-8]/g) ?? [];
      if (squares.length < 2) return match;
      const isCapture = /[:x–—]/.test(match);
      if (isCapture) {
        const first = `${squareWords(squares[0])}dan`;
        const rest = squares.slice(1).map((sq, i) => {
          const words = squareWords(sq);
          return i === squares.length - 2 ? `${words}ni` : words;
        });
        return `${first} ${rest.join(' va ')} urib o‘tamiz`;
      }
      return `${squareWords(squares[0])}dan ${squareWords(squares[squares.length - 1])}ga`;
    },
  );

  // 3. Yakka kataklar: a1 -> a bir, h8 -> ash sakkiz.
  out = out.replace(/(?<![a-z0-9])([a-h])([1-8])(?![a-z0-9])/gi, (match, file, rank) => {
    return `${FILE_WORDS[file.toLowerCase()]} ${RANK_WORDS[Number(rank)]}`;
  });

  // 4. Sonlar: "5 ta" -> "beshta", "6 yurishda" -> "olti yurishda".
  out = out.replace(/\b(\d+)\s+ta\b/gi, (match, digits) => `${numberToUzbekWords(digits)}ta`);
  out = out.replace(/\b(\d+)\b/g, (match, digits) => numberToUzbekWords(digits));

  return out;
}

/* --- Tuzoq bazasi --------------------------------------------------------- */

/**
 * Har bir tuzoq: nom, g'olib tomon, hook, TTS matnlari va yurishlar.
 * `line` — 1-yurishdan boshlab qonuniy yurishlar (`c3-d4`, `b6:d4:f2`).
 * `blunderMoveIndex` — raqib xato yurishining 0-bazali indeksi;
 * `quizMoveIndex` — hal qiluvchi zarba indeksi (blunder + 1).
 */
const TRAPS = [
  {
    id: 'trap_01',
    name: 'Shahar partiyasi — Shirin qopqon',
    winnerSide: 'WHITE',
    hookText: 'Bitta yem bilan 7 yurishda yuting!',
    quizPrompt: 'Qopqon qayerda? Hal qiluvchi yurishni toping!',
    line: ['c3-d4', 'd6-c5', 'd2-c3', 'c7-d6', 'd4-e5', 'f6:d4', 'c3:e5:c7:a5'],
    blunderMoveIndex: 5,
    quizMoveIndex: 6,
    introHook: 'Biling! Oq donada bitta yem bilan raqibni 7 yurishda mot qila olasiz!',
    quizQuestion: 'To‘xtang! Raqib yemga uchdi. Qopqon qayerda? Uch soniya ichida toping!',
    outroLesson: 'Yemga yugurgan raqib o‘z yo‘lini o‘zi yopib qo‘ydi. Qopqonga tushmaslik uchun obuna bo‘ling!',
    lesson: 'Qopqonga tushmaslik uchun markaziy kataklarni nazorat qiling.',
  },
  {
    id: 'trap_02',
    name: 'Shahar partiyasi — Markaziy qopqon',
    winnerSide: 'WHITE',
    hookText: 'Markazda bitta yem — va zanjirli zarb!',
    quizPrompt: 'Raqib kutilmagan zarbni tanladi. To‘g‘ri yurish qaysi?',
    line: ['c3-d4', 'd6-e5', 'd2-c3', 'e7-d6', 'd4-c5', 'b6:d4', 'e3:c5:e7:g5'],
    blunderMoveIndex: 5,
    quizMoveIndex: 6,
    introHook: 'Diqqat! Oq donada 7 yurishda uch toshni yeb qo‘yadigan yashirin tuzoq bor!',
    quizQuestion: 'To‘xtang! Raqib yemga ochko‘zlik qildi. Qaysi zarba uni paqqos tushiradi?',
    outroLesson: 'Ochko‘z raqib yemga uchdi va uch toshidan ayrildi. Har doim zarbani oxirigacha hisoblang!',
    lesson: 'Yemni olishdan oldin raqibning javob zarbasini tekshiring.',
  },
  {
    id: 'trap_03',
    name: 'Kosyak uslubi — Yashirin yem',
    winnerSide: 'WHITE',
    hookText: 'Dadil suring: bitta yem uch toshni olib keladi!',
    quizPrompt: 'Tuzoq yopildi. Zanjirni davom ettiruvchi yurishni toping!',
    line: ['c3-b4', 'd6-e5', 'g3-h4', 'e7-d6', 'b4-c5', 'b6:d4', 'e3:c5:e7:g5'],
    blunderMoveIndex: 5,
    quizMoveIndex: 6,
    introHook: 'Biling! Qanotdagi dadil surish bilan oq dona 7 yurishda uch toshni oladi!',
    quizQuestion: 'To‘xtang! Raqib yemni oldi. Qopqon qayerda? Hal qiluvchi zarbani toping!',
    outroLesson: 'Raqib yemga yugurib, o‘z qatorini ochib berdi. Tuzoqqa tushmaslik uchun obuna bo‘ling!',
    lesson: 'Qanotdagi yem orqasida doim zanjirli zarba bo‘lishi mumkin.',
  },
  {
    id: 'trap_04',
    name: 'Tychok uslubi — Qanot tuzog‘i',
    winnerSide: 'WHITE',
    hookText: 'Bitta yem bilan 7 yurishda uch toshni supurib tashlang!',
    quizPrompt: 'Hal qiluvchi yurishni toping!',
    line: ['c3-b4', 'f6-e5', 'd2-c3', 'e7-f6', 'b4-c5', 'b6:d4', 'e3:c5:e7:g5'],
    blunderMoveIndex: 5,
    quizMoveIndex: 6,
    introHook: 'Diqqat! Oq dona 7 yurishda raqibning uch toshini bitta zarbada supurib tashlaydi!',
    quizQuestion: 'To‘xtang! Ochko‘z raqib yemga uchdi. Qopqon qayerda? Uch soniya ichida toping!',
    outroLesson: 'Yemga yugurgan raqib o‘z saflarini ochib qo‘ydi. Tuzoqlarni o‘rganish uchun obuna bo‘ling!',
    lesson: 'Yemga uchishdan oldin raqibning zanjirli zarbasini ko‘ring.',
  },
  {
    id: 'trap_05',
    name: 'Petrov o‘yini — Qanot qopqoni',
    winnerSide: 'WHITE',
    hookText: 'Dadil suring: 7 yurishda bitta yem bilan yuting!',
    quizPrompt: 'Raqib tuzoqqa tushdi. Yutuvchi zarbani toping!',
    line: ['g3-h4', 'd6-c5', 'f2-g3', 'c7-d6', 'h4-g5', 'h6:f4', 'g3:e5:c7:a5'],
    blunderMoveIndex: 5,
    quizMoveIndex: 6,
    introHook: 'Qanotda dadil suring! Oq dona 7 yurishda bitta yem bilan uch toshni oladi!',
    quizQuestion: 'To‘xtang! Raqib yemga uchdi. Qopqon qayerda? Hal qiluvchi yurishni toping!',
    outroLesson: 'Ochko‘z raqib yemni oldi-yu, uch toshidan ayrildi. Qopqonga tushmaslik uchun obuna bo‘ling!',
    lesson: 'Qanotda yem tashlashdan oldin markazni mustahkamlang.',
  },
  {
    id: 'trap_06',
    name: 'Kogan o‘yini — Markazdagi tuzoq',
    winnerSide: 'WHITE',
    hookText: '7 yurishda paqqos tushiradigan tuzoq!',
    quizPrompt: 'Qopqon qayerda? Zarb yurishini toping!',
    line: ['e3-f4', 'd6-c5', 'c3-b4', 'c7-d6', 'f4-g5', 'h6:f4', 'g3:e5:c7:a5'],
    blunderMoveIndex: 5,
    quizMoveIndex: 6,
    introHook: 'Biling! Markazda dadil suring — 7 yurishda uch toshli zarba sizni kutmoqda!',
    quizQuestion: 'To‘xtang! Raqib yemga uchdi. Qopqon qayerda? Uch soniya ichida toping!',
    outroLesson: 'Yemga yugurgan raqib o‘z markazini bo‘shatdi. Tuzoqni o‘tkazib yubormaslik uchun obuna bo‘ling!',
    lesson: 'Markaziy yurishlarni hisoblab, yemni faqat tayyor zarbadan keyin tashlang.',
  },
  {
    id: 'trap_07',
    name: 'Kol — Qora tomonning qopqoni',
    winnerSide: 'BLACK',
    hookText: 'Qora dona uchun: bitta yem bilan 6 yurishda yuting!',
    quizPrompt: 'Oq dona qopqonga tushdi. Qora uchun hal qiluvchi zarbani toping!',
    line: ['c3-d4', 'b6-a5', 'd2-c3', 'a5-b4', 'a3:c5', 'd6:b4:d2:f4'],
    blunderMoveIndex: 4,
    quizMoveIndex: 5,
    introHook: 'Ehtiyot bo‘ling! Qora dona 6 yurishda bitta yem bilan mot qilishga tayyor!',
    quizQuestion: 'To‘xtang! Oq dona yemga uchdi. Qora uchun qopqon qayerda? Uch soniya ichida toping!',
    outroLesson: 'Ochko‘z oq dona yemga uchdi va uch toshini yo‘qotdi. Tuzoqlarni o‘rganish uchun obuna bo‘ling!',
    lesson: 'Qora ham yem tashlashi mumkin — markaziy kataklarni nazorat qiling.',
  },
  {
    id: 'trap_08',
    name: 'Shahar partiyasi — Qora qarshi tuzoq',
    winnerSide: 'BLACK',
    hookText: 'Qora dona 6 yurishda paqqos tushiradi!',
    quizPrompt: 'Qora nimani o‘ynashi kerak? Hal qiluvchi zarbani toping!',
    line: ['c3-d4', 'f6-g5', 'd2-c3', 'g5-f4', 'g3:e5', 'd6:f4:d2:b4'],
    blunderMoveIndex: 4,
    quizMoveIndex: 5,
    introHook: 'Diqqat! Qora dona 6 yurishda uch toshni bitta zarbada supurib tashlaydi!',
    quizQuestion: 'To‘xtang! Oq dona yemni oldi. Qora uchun qopqon qayerda? Uch soniya ichida toping!',
    outroLesson: 'Yemga yugurgan oq dona o‘zi uchun tuzoq qazib qo‘ydi. Qopqonga tushmaslik uchun obuna bo‘ling!',
    lesson: 'Yemni ko‘rganda raqibning qarshi zarbasini oldindan hisoblang.',
  },
  {
    id: 'trap_09',
    name: 'Kiyev himoyasi — Qora tuzoq',
    winnerSide: 'BLACK',
    hookText: 'Qora dona: bitta yem va 6 yurishda g‘alaba!',
    quizPrompt: 'Oq tuzoqqa tushdi. Qora uchun eng kuchli zarbani toping!',
    line: ['e3-f4', 'd6-c5', 'f2-e3', 'c5-b4', 'a3:c5', 'b6:d4:f2:h4'],
    blunderMoveIndex: 4,
    quizMoveIndex: 5,
    introHook: 'Biling! Qora dona 6 yurishda bitta yem bilan uch toshni oladi!',
    quizQuestion: 'To‘xtang! Oq dona yemga uchdi. Qopqon qayerda? Hal qiluvchi yurishni toping!',
    outroLesson: 'Yemga yugurgan oq dona uch toshidan ayrildi. Tuzoqlarni o‘rganish uchun obuna bo‘ling!',
    lesson: 'Qanotdan kelgan yemga ishonmang — avval qarshi zarbani tekshiring.',
  },
  {
    id: 'trap_10',
    name: 'Leningrad himoyasi — Qarshi zarb',
    winnerSide: 'BLACK',
    hookText: 'Qora dona 6 yurishda zanjirli zarb bilan yutadi!',
    quizPrompt: 'Qora qanday yurish bilan yutadi?',
    line: ['g3-f4', 'd6-c5', 'f2-g3', 'c5-d4', 'c3:e5', 'f6:d4:f2:h4'],
    blunderMoveIndex: 4,
    quizMoveIndex: 5,
    introHook: 'Diqqat! Qora dona 6 yurishda dadil surib, uch toshni birdan oladi!',
    quizQuestion: 'To‘xtang! Oq dona yemni oldi. Qora uchun qopqon qayerda? Uchinchi soniyada toping!',
    outroLesson: 'Ochko‘z oq dona yemga uchdi va zanjirli zarbni o‘tkazib yubordi. Obuna bo‘ling!',
    lesson: 'Har bir yemdan oldin raqibning zanjirli zarbasini ko‘rib chiqing.',
  },
  {
    id: 'trap_11',
    name: 'Romanichev o‘yini — Aldov tuzog‘i',
    winnerSide: 'WHITE',
    hookText: 'Bitta yem — va 7 yurishda uch toshli zarba!',
    quizPrompt: 'Qopqon qayerda? Hal qiluvchi yurishni toping!',
    line: ['e3-f4', 'f6-e5', 'f2-e3', 'e7-f6', 'f4-g5', 'h6:f4', 'e3:g5:e7:c5'],
    blunderMoveIndex: 5,
    quizMoveIndex: 6,
    introHook: 'Biling! Oq dona 7 yurishda bitta yem bilan uch toshni supurib tashlaydi!',
    quizQuestion: 'To‘xtang! Raqib yemga uchdi. Qopqon qayerda? Uch soniya ichida toping!',
    outroLesson: 'Yemga yugurgan raqib o‘z yo‘lini o‘zi yopib qo‘ydi. Qopqonga tushmaslik uchun obuna bo‘ling!',
    lesson: 'Aldov yemidan keyin zarbani oxirigacha hisoblang.',
  },
  {
    id: 'trap_12',
    name: 'Blinder o‘yini — Tosh yo‘qotish tuzog‘i',
    winnerSide: 'WHITE',
    hookText: 'Dadil suring: 7 yurishda bitta yem bilan yuting!',
    quizPrompt: 'Raqib yemga uchdi. To‘g‘ri zarbani toping!',
    line: ['g3-h4', 'b6-c5', 'f2-g3', 'c7-b6', 'h4-g5', 'h6:f4', 'g3:e5:c7:a5'],
    blunderMoveIndex: 5,
    quizMoveIndex: 6,
    introHook: 'Diqqat! Oq dona 7 yurishda bitta yem bilan uch toshni olib ketadi!',
    quizQuestion: 'To‘xtang! Raqib yemga uchdi. Qopqon qayerda? Hal qiluvchi yurishni toping!',
    outroLesson: 'Ochko‘z raqib yemga uchdi va uch toshidan ayrildi. Tuzoqlarni o‘rganish uchun obuna bo‘ling!',
    lesson: 'Yemga yugurishdan oldin raqibning javob zarbasini tekshiring.',
  },
];

const COMMENTS = {
  NORMAL: ['O‘yinni boshlaymiz', 'Markazni egallaymiz', 'Donni rivojlantiramiz', 'Rejani tayyorlaymiz', 'Pozitsiyani mustahkamlaymiz'],
  BAIT: ['Yem tashlaymiz — dadil suring!', 'Jozibali tuzoq: yemni taklif qilamiz', 'Raqibni ochko‘zlikka chorlaymiz'],
  BLUNDER: ['Ochko‘z raqib yemga uchdi!', 'Raqib tuzoqqa tushdi!', 'Vasvasa g‘alaba qildi — yem olindi!'],
  TRAP_STRIKE: ['Paaqqos tushiradi — zarba!', 'Bitta zarbada supurib tashlaymiz!', 'Tuzoq yopildi: zanjirli zarb!'],
};

const VOICE_NORMAL = [
  (move) => `Keyingi yurish — ${move}. Dadil suring!`,
  (move) => `Yangi yurish: ${move}. Davom etamiz!`,
  (move) => `Endi ${move}. O‘yin qiziydi!`,
];

function tagFor(index, blunderMoveIndex, quizMoveIndex) {
  if (index === blunderMoveIndex) return 'BLUNDER';
  if (index === quizMoveIndex) return 'TRAP_STRIKE';
  if (index === blunderMoveIndex - 1) return 'BAIT';
  return 'NORMAL';
}

function voiceTextFor(index, rawNotation, tag, seed) {
  let template;
  if (tag === 'BLUNDER') {
    template = 'Ochko‘z raqib yemga uchdi! U tuzoqqa tushdi!';
  } else if (tag === 'TRAP_STRIKE') {
    template = `Voy! ${rawNotation}. Tuzoq yopildi — paqqos tushiradi!`;
  } else if (tag === 'BAIT') {
    template = `Mana shu yerda yem — ${rawNotation}! Dadil suring, raqibni vasvasaga solamiz!`;
  } else if (index === 0) {
    template = `O‘yinni ${rawNotation} yurish bilan boshlaymiz.`;
  } else {
    template = VOICE_NORMAL[(seed + index) % VOICE_NORMAL.length](rawNotation);
  }
  return format_for_uzbek_tts(template);
}

/** Bitta tuzoqni talab qilingan JSON strukturasiga aylantiradi. */
export function buildTrapExport(trap) {
  const moves = buildMovesExport(START_FEN, trap.line);
  const blunderMoveIndex = trap.blunderMoveIndex;
  const quizMoveIndex = trap.quizMoveIndex ?? blunderMoveIndex + 1;
  const seed = Number(String(trap.id).replace(/\D/g, '')) || 0;

  const exportMoves = moves.map((move, index) => {
    const tag = tagFor(index, blunderMoveIndex, quizMoveIndex);
    const pool = COMMENTS[tag];
    const comment = pool[(seed + index) % pool.length];
    const rawNotation = trap.line[index];
    return {
      from: move.from,
      to: move.to,
      captured: move.captured,
      notation: move.notation,
      tag,
      comment: format_for_uzbek_tts(comment).replace(/\s+/g, ' ').trim(),
      voiceText: voiceTextFor(index, rawNotation, tag, seed),
    };
  });

  return {
    id: trap.id,
    type: 'TRAP',
    name: trap.name,
    winnerSide: trap.winnerSide,
    hookText: trap.hookText.replace(/[’‘ʻʼʹ'`´′]/g, '‘'),
    blunderMoveIndex,
    quizMoveIndex,
    quizPrompt: trap.quizPrompt.replace(/[’‘ʻʼʹ'`´′]/g, '‘'),
    ttsScript: {
      introHook: format_for_uzbek_tts(trap.introHook),
      quizQuestion: format_for_uzbek_tts(trap.quizQuestion),
      outroLesson: format_for_uzbek_tts(trap.outroLesson),
    },
    moves: exportMoves,
    outroLesson: trap.lesson.replace(/[’‘ʻʼʹ'`´′]/g, '‘'),
  };
}

/** Barcha tuzoqli debyutlar ro'yxati (xom yozuvlar). */
export function allTraps() {
  return TRAPS.map((trap) => ({
    ...trap,
    winMoves: trap.line.length,
    blunderMoveIndex: trap.blunderMoveIndex,
    quizMoveIndex: trap.quizMoveIndex ?? trap.blunderMoveIndex + 1,
  }));
}

export function findTrap(rawId) {
  const id = String(rawId ?? '').trim().toLowerCase();
  if (!id) return null;
  const found = TRAPS.find((trap) => trap.id.toLowerCase() === id) ?? null;
  if (!found) return null;
  return {
    ...found,
    quizMoveIndex: found.quizMoveIndex ?? found.blunderMoveIndex + 1,
  };
}

/** ID bo'yicha tayyor trap JSON obyekti; topilmasa `null`. */
export function exportTrapJson(rawId) {
  const trap = findTrap(rawId);
  if (!trap) return null;
  try {
    return buildTrapExport(trap);
  } catch (err) {
    console.error('trap export xatosi:', trap.id, err);
    return null;
  }
}
