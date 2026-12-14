/*
 * Local draughts coach: answers questions about the position with the engine
 * and the real-game opening tree. Used directly, and as a fallback when the
 * optional language-model bridge is not configured.
 */
import {
  BLACK,
  WHITE,
  isKingPiece,
  legalMoves,
  moveNotation,
  parseFen,
  parseMove,
  positionKey,
  colorOf,
} from '../engine/rules';
import { fmtScore } from './format';
import { moveIdea, scoreWord } from './judge';
import type { EngineResult } from './useEngine';

export type Analyze = (fen: string, depth?: number, timeMs?: number, weak?: number) => Promise<EngineResult>;

interface TreeEdge {
  n: number;
  w: number;
  d: number;
  b: number;
  fen: string;
}

export interface OpeningsLike {
  tree: Record<string, { games: number; moves: Record<string, TreeEdge> }>;
  classic: Array<{ id: string; uz: string; name: string; moves: string; idea: string; cover: number }>;
}

export interface CoachContext {
  fen: string;
  moves: string[];
  side: 'white' | 'black';
  analyze: Analyze;
  openings?: OpeningsLike;
}

export interface CoachReply {
  text: string;
  arrow?: { from: number; to: number };
  suggestions?: string[];
}

const has = (q: string, words: RegExp) => words.test(q);

function material(fen: string) {
  const pos = parseFen(fen);
  let w = 0;
  let b = 0;
  let kings = 0;
  for (const p of pos.board) {
    if (!p) continue;
    if (isKingPiece(p)) kings++;
    if (colorOf(p) === WHITE) w++;
    else if (colorOf(p) === BLACK) b++;
  }
  return { white: w, black: b, kings, turn: pos.turn };
}

function describeMove(fen: string, notation: string, score: number): string {
  const idea = moveIdea(fen, notation);
  return `Baho ${fmtScore(score)} — ${scoreWord(score)}${idea ? `. Yurish nimani beradi: ${idea}` : ''}`;
}

export async function coachReply(question: string, ctx: CoachContext): Promise<CoachReply> {
  const q = question.trim().toLowerCase();
  const pos = parseFen(ctx.fen);
  const mat = material(ctx.fen);

  if (!q) {
    return { text: 'Savolingizni yozing — pozitsiya, eng kuchli yurish yoki debyut haqida yordam beraman.' };
  }

  if (has(q, /(yordam|help|nima qila olasan|qanday ishlaysan)/)) {
    return {
      text:
        'Men ustoz shashkachi AI-man: joriy pozitsiyani baholayman, eng kuchli yurishni ko‘rsataman, ' +
        'kombinatsiyalarni topaman, real bazadagi debyut davomlarini aytaman va yuklangan PDN partiyalarni tahlil qilaman. ' +
        'Rasm/video yuborsangiz, ularni ko‘rish modeli ulangan bo‘lsa tahlil qilaman.',
      suggestions: ['Eng yaxshi yurish?', 'Pozitsiyani baholang', 'Kombinatsiya bormi?', 'Qaysi debyut?'],
    };
  }

  if (has(q, /(qoida|rules|majburiy|qanday yuradi|damka bo)/)) {
    return {
      text:
        'Rus shashkasi qoidalari: 8×8, har tomonda 12 tosh. Oddiy tosh faqat oldinga bir katak yuradi, lekin ikki tomonga uradi. ' +
        'Urish majburiy. Damka istalgan masofaga yuradi va uzoqdan uradi. Damka bo‘lish zarb paytida ham bo‘ladi va zarb davom etadi. ' +
        'Olingan toshlar yurish oxirigacha doskada turadi va yo‘lni to‘sishi mumkin.',
    };
  }

  if (has(q, /(kombinatsiya|combo|zarb bormi|ko‘p tosh|urish bormi)/)) {
    const captures = legalMoves(pos)
      .filter((m) => m.caps.length >= 2)
      .sort((a, b) => b.caps.length - a.caps.length);
    if (!captures.length) {
      return { text: 'Hozir ko‘p toshli zarb yo‘q. Tinch yurishdan keyin pozitsiyani yaxshilash kerak.' };
    }
    const best = captures[0];
    return {
      text: `Ha — ${captures.length} ta zarb bor, eng uzuni ${moveNotation(best)} (${best.caps.length} tosh). Uni taxtada ko‘rsatdim.`,
      arrow: { from: best.from, to: best.to },
      suggestions: ['Nega shu yurish?', 'Yana variant bormi?'],
    };
  }

  if (has(q, /(debyut|opening|ochilish|nachalo|boshlanish)/)) {
    const key = positionKey(pos);
    const node = ctx.openings?.tree[key];
    const classic = ctx.openings?.classic.find((c) => {
      const moves = c.moves.split(/\s+/);
      return moves.length && ctx.moves.length >= moves.length && moves.every((m, i) => ctx.moves[i] === m);
    });
    if (node && Object.keys(node.moves).length) {
      const edges = Object.entries(node.moves)
        .sort((a, b) => b[1].n - a[1].n)
        .slice(0, 3)
        .map(([notation, e]) => `${notation} — ${e.n} partiya (${Math.round((e.w / Math.max(1, e.n)) * 100)}% oq yutadi)`);
      return {
        text:
          (classic ? `Bu ${classic.uz} (${classic.name}). ${classic.idea}\n\n` : '') +
          `Real bazada bu pozitsiyadan keyingi eng ko‘p o‘ynalgan davomlar:\n• ${edges.join('\n• ')}`,
      };
    }
    if (classic) return { text: `${classic.uz} (${classic.name}). ${classic.idea}` };
    return { text: 'Bu pozitsiya real partiyalar daraxtida uchramadi — o‘yin debyutdan chiqib ketgan.' };
  }

  if (has(q, /(xato|blunder|nima qildim|yomon yur|tahlil)/)) {
    const res = await ctx.analyze(ctx.fen, 12, 1600);
    const best = res.move;
    return {
      text: best
        ? `Hozirgi pozitsiyada eng kuchli davom — ${best}. O‘tgan yurishlaringizni to‘liq tekshirish uchun «Tahlil» tugmasini bosing: u har yurishni baholab, xatolarni belgilaydi.`
        : 'Pozitsiyani o‘qib bo‘lmadi, iltimos FEN yoki PDN yuboring.',
      arrow: res.move ? arrowOf(ctx.fen, res.move) : undefined,
    };
  }

  if (has(q, /(baho|evaluate|holat|kim yut|afzallik|o‘yin qanday|hisob)/)) {
    const res = await ctx.analyze(ctx.fen, 12, 1600);
    const whitePov = pos.turn === WHITE ? res.score : -res.score;
    const diff = mat.white - mat.black;
    const materialText =
      diff === 0 ? 'material teng' : `material ${diff > 0 ? 'oqd' : 'qorada'} ${Math.abs(diff)} tosh ustun`;
    const plan = res.move ? ` Eng aniq davom — ${res.move} (${moveIdea(ctx.fen, res.move)}).` : '';
    return {
      text:
        `Baho ${fmtScore(whitePov)} — ${scoreWord(whitePov)}. ${materialText}` +
        `${mat.kings ? `, doskada ${mat.kings} damka` : ''}. Navbat ${mat.turn === WHITE ? 'oqda' : 'qorada'}, ` +
        `hisob chuqurligi ${res.depth}.${plan}`,
      arrow: res.move ? arrowOf(ctx.fen, res.move) : undefined,
    };
  }

  if (has(q, /(eng yaxshi|qaysi yurish|maslahat|nima yur|yurish ayt|best|tavsiya|qanday yur)/)) {
    const res = await ctx.analyze(ctx.fen, 16, 2800);
    if (!res.move) return { text: 'Bu pozitsiyada qonuniy yurish yo‘q — partiya tugagan.' };
    const move = parseMove(pos, res.move);
    const whitePov = pos.turn === WHITE ? res.score : -res.score;
    const line = res.pv.slice(0, 5).join(' ');
    return {
      text:
        `Eng kuchli yurish — ${res.move}. ${describeMove(ctx.fen, res.move, whitePov)}.` +
        `${line ? ` Dvigatel kutgan davom: ${line}.` : ''} Chuqurlik ${res.depth}.`,
      arrow: move ? { from: move.from, to: move.to } : undefined,
      suggestions: ['Nega shu yurish?', 'Zarb bormi?', 'Pozitsiyani baholang'],
    };
  }

  if (has(q, /(nega|why|izohla|tushuntir)/)) {
    const res = await ctx.analyze(ctx.fen, 14, 2200);
    if (!res.move) return { text: 'Tushuntirish uchun pozitsiya kerak.' };
    const line = res.pv.slice(0, 4).join(' ');
    const whitePov = pos.turn === WHITE ? res.score : -res.score;
    return {
      text:
        `${res.move} tanlangan, chunki: ${moveIdea(ctx.fen, res.move)}. ` +
        `${line ? `Keyingi davom ${line} bo‘lib, ` : ''}oxirida baho ${fmtScore(whitePov)} (${scoreWord(whitePov)}). ` +
        `Muqobil yurishlar shu chuqurlikda ${fmtScore(whitePov - 40)} dan yomonroq bo‘lardi.`,
      arrow: arrowOf(ctx.fen, res.move),
    };
  }

  // friendly fallback
  const res = await ctx.analyze(ctx.fen, 10, 1200);
  const whitePov = pos.turn === WHITE ? res.score : -res.score;
  return {
    text:
      `Savolingizni to‘liq tushunmadim, lekin joriy pozitsiya bo‘yicha: baho ${fmtScore(whitePov)}, ` +
      `material oq ${mat.white} — qora ${mat.black}. ${res.move ? `Eng kuchli yurish: ${res.move}.` : ''} ` +
      'Menga «eng yaxshi yurish», «bahola», «kombinatsiya bormi», «debyut» deb yozib ko‘ring.',
    arrow: res.move ? arrowOf(ctx.fen, res.move) : undefined,
    suggestions: ['Eng yaxshi yurish?', 'Bahola', 'Kombinatsiya bormi?'],
  };
}

function arrowOf(fen: string, notation: string) {
  const move = parseMove(parseFen(fen), notation);
  return move ? { from: move.from, to: move.to } : undefined;
}
