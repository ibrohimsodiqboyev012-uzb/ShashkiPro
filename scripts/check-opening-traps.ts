/**
 * Tuzoqli debyutlar eksportini tekshiradi:
 *   bun scripts/check-opening-traps.ts
 */
import {
  allTraps,
  exportTrapJson,
  format_for_uzbek_tts,
} from '../api/_openingTraps.js';
import {
  START_FEN,
  applyMove,
  parseFen,
  parseMove,
} from '../src/engine/rules.ts';

let failed = 0;
function check(name: string, ok: boolean, extra = '') {
  if (!ok) failed++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
}

// 1. format_for_uzbek_tts talablari.
check('format c3-d4', format_for_uzbek_tts('c3-d4') === 'se uchdan de to‘rtga', format_for_uzbek_tts('c3-d4'));
check(
  'format b6:d4:f2',
  format_for_uzbek_tts('b6:d4:f2') === 'be oltidan de to‘rt va ef ikkini urib o‘tamiz',
  format_for_uzbek_tts('b6:d4:f2'),
);
check('format 5 ta dona', format_for_uzbek_tts('5 ta dona') === 'beshta dona', format_for_uzbek_tts('5 ta dona'));
check('format 6 yurishda', format_for_uzbek_tts('6 yurishda') === 'olti yurishda', format_for_uzbek_tts('6 yurishda'));
check('format apostrophe', format_for_uzbek_tts("o'yinga g'olib") === 'o‘yinga g‘olib', format_for_uzbek_tts("o'yinga g'olib"));
const squares: Array<[string, string]> = [
  ['a1', 'a bir'],
  ['b2', 'be ikki'],
  ['c3', 'se uch'],
  ['d4', 'de to‘rt'],
  ['e5', 'ye besh'],
  ['f6', 'ef olti'],
  ['g7', 'je yetti'],
  ['h8', 'ash sakkiz'],
];
for (const [sq, word] of squares) {
  check(`square ${sq}`, format_for_uzbek_tts(sq) === word, format_for_uzbek_tts(sq));
}

// 2. Har bir tuzoq: qonuniy yurishlar, tuzilma va TTS matnlari.
const traps = allTraps();
check('trap soni', traps.length >= 8, String(traps.length));
const requiredKeys = [
  'id', 'type', 'name', 'winnerSide', 'hookText', 'blunderMoveIndex',
  'quizMoveIndex', 'quizPrompt', 'ttsScript', 'moves', 'outroLesson',
];

for (const trap of traps) {
  const exp = exportTrapJson(trap.id);
  if (!exp) {
    check(`${trap.id} export`, false);
    continue;
  }
  check(`${trap.id} keys`, JSON.stringify(Object.keys(exp)) === JSON.stringify(requiredKeys));
  check(`${trap.id} type`, exp.type === 'TRAP');
  check(`${trap.id} tts keys`, JSON.stringify(Object.keys(exp.ttsScript)) === JSON.stringify(['introHook', 'quizQuestion', 'outroLesson']));

  // Engine bilan yurishlarni qayta o'ynash va solishtirish.
  let pos = parseFen(START_FEN);
  let legal = true;
  const tags: string[] = [];
  for (let i = 0; i < trap.line.length; i++) {
    const move = parseMove(pos, trap.line[i]);
    if (!move) {
      legal = false;
      break;
    }
    const exported = exp.moves[i];
    const captured = move.caps.map((sq) => String.fromCharCode(97 + (sq & 7)) + ((sq >> 3) + 1));
    const path = move.path.map((sq) => String.fromCharCode(97 + (sq & 7)) + ((sq >> 3) + 1));
    const notation = path.join(move.caps.length ? ':' : '-');
    if (
      exported.from !== String.fromCharCode(97 + (move.from & 7)) + ((move.from >> 3) + 1) ||
      exported.to !== String.fromCharCode(97 + (move.to & 7)) + ((move.to >> 3) + 1) ||
      JSON.stringify(exported.captured) !== JSON.stringify(captured) ||
      exported.notation !== notation
    ) {
      legal = false;
    }
    tags.push(exported.tag);
    pos = applyMove(pos, move);
  }
  check(`${trap.id} legal line`, legal, trap.line.join(' '));
  check(`${trap.id} blunder tag`, tags[exp.blunderMoveIndex] === 'BLUNDER', tags.join(','));
  check(`${trap.id} strike tag`, tags[exp.quizMoveIndex] === 'TRAP_STRIKE', tags.join(','));
  check(`${trap.id} strike caps`, exp.moves[exp.quizMoveIndex].captured.length >= 2, String(exp.moves[exp.quizMoveIndex].captured.length));
  check(`${trap.id} bait tag`, tags[exp.blunderMoveIndex - 1] === 'BAIT', tags.join(','));

  // TTS maydonlarida raqam va lotin apostrofi bo'lmasligi kerak.
  const ttsTexts = [exp.ttsScript.introHook, exp.ttsScript.quizQuestion, exp.ttsScript.outroLesson, ...exp.moves.map((m) => m.voiceText)];
  check(`${trap.id} tts no digits`, ttsTexts.every((t) => !/\d/.test(t)));
  check(`${trap.id} tts apostrophe`, ttsTexts.every((t) => !/['’ʻʼʹ`´′]/.test(t)));
  check(`${trap.id} move fields`, exp.moves.every((m) => JSON.stringify(Object.keys(m)) === JSON.stringify(['from', 'to', 'captured', 'notation', 'tag', 'comment', 'voiceText'])));
}

console.log('\n--- trap_01 JSON ---');
console.log(JSON.stringify(exportTrapJson('trap_01'), null, 2));
console.log(failed ? `\n${failed} ta xato` : '\nBarchasi o‘tdi');
process.exit(failed ? 1 : 0);
