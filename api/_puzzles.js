/**
 * Kunlik masalalar (Telegram bot).
 *
 * Har bir masala: boshlang'ich holat (FEN), to'g'ri birinchi yurish va
 * uchta javob varianti (A, B, C). Manba — `public/data/tactics.json` va
 * `public/data/puzzles-*.json` dagi haqiqiy o'yin pozitsiyalari.
 *
 * Yangilash: `bun run scripts/gen-puzzles.ts`.
 */
/**
 * @typedef {{ id: string, fen: string, theme: string, best: string,
 *   options: Array<{ key: 'A' | 'B' | 'C', move: string, ok: boolean }> }} BotPuzzle
 */

/** @type {BotPuzzle[]} */
export const PUZZLES = [
  {
    "id": "q01",
    "fen": "W:Wa1,We1,Wg1,Wd2K,Wa3:Bc3,Bg5,Bc7",
    "theme": "Zarb",
    "best": "d2:a5:d8:h4",
    "options": [
      {
        "key": "A",
        "move": "d2:a5:d8:h4",
        "ok": true
      },
      {
        "key": "B",
        "move": "d2:b4",
        "ok": false
      },
      {
        "key": "C",
        "move": "d2:h6",
        "ok": false
      }
    ]
  },
  {
    "id": "q02",
    "fen": "W:Wc1,We1,Wg1,Wb2,We3,Wh4,Wg5K:Ba3,Bf6,Bc7",
    "theme": "G‘alvir",
    "best": "g5:d8:b6",
    "options": [
      {
        "key": "A",
        "move": "g5:d8:a5",
        "ok": false
      },
      {
        "key": "B",
        "move": "g5:e7",
        "ok": false
      },
      {
        "key": "C",
        "move": "g5:d8:b6",
        "ok": true
      }
    ]
  },
  {
    "id": "q03",
    "fen": "W:Wa1K:Bc3,Be7",
    "theme": "G‘alvir",
    "best": "a1:f6:d8",
    "options": [
      {
        "key": "A",
        "move": "a1:e5",
        "ok": false
      },
      {
        "key": "B",
        "move": "a1:f6:d8",
        "ok": true
      },
      {
        "key": "C",
        "move": "a1:d4",
        "ok": false
      }
    ]
  },
  {
    "id": "q04",
    "fen": "W:Wa3,Wc3,Wh4,Wb8K:Bg5,Bc7",
    "theme": "G‘alvir",
    "best": "b8:f4:h6",
    "options": [
      {
        "key": "A",
        "move": "b8:f4:h6",
        "ok": true
      },
      {
        "key": "B",
        "move": "b8:d6",
        "ok": false
      },
      {
        "key": "C",
        "move": "b8:e5",
        "ok": false
      }
    ]
  },
  {
    "id": "q05",
    "fen": "W:We1,Wg1,Wf2,Wb6,Wb8K:Bb2,Bd2,Bh2,Be5,Bg5,Be7,Bg7",
    "theme": "Zarb",
    "best": "b8:f4:h6:f8:a3:c1:e3",
    "options": [
      {
        "key": "A",
        "move": "b8:f4:c1:a3:f8:h6:e3",
        "ok": false
      },
      {
        "key": "B",
        "move": "b8:f4:c1:a3:f8:h6:f4",
        "ok": false
      },
      {
        "key": "C",
        "move": "b8:f4:h6:f8:a3:c1:e3",
        "ok": true
      }
    ]
  },
  {
    "id": "q06",
    "fen": "W:We1,Wa3,We5,Wh6:Be3,Be7,Bg7",
    "theme": "Zarb",
    "best": "h6:f8:c5:f2",
    "options": [
      {
        "key": "A",
        "move": "h6:f8:c5:g1",
        "ok": false
      },
      {
        "key": "B",
        "move": "h6:f8:c5:f2",
        "ok": true
      },
      {
        "key": "C",
        "move": "h6:f8:b4",
        "ok": false
      }
    ]
  },
  {
    "id": "q07",
    "fen": "W:Wg1,Wh6K:Bf4,Bc5K",
    "theme": "G‘alvir",
    "best": "h6:e3:b6",
    "options": [
      {
        "key": "A",
        "move": "h6:e3:b6",
        "ok": true
      },
      {
        "key": "B",
        "move": "h6:c1",
        "ok": false
      },
      {
        "key": "C",
        "move": "h6:d2",
        "ok": false
      }
    ]
  },
  {
    "id": "q08",
    "fen": "W:Wa7K:Bg3,Bb6K",
    "theme": "Tuzoq",
    "best": "a7:f2:h4",
    "options": [
      {
        "key": "A",
        "move": "a7:c5",
        "ok": false
      },
      {
        "key": "B",
        "move": "a7:d4",
        "ok": false
      },
      {
        "key": "C",
        "move": "a7:f2:h4",
        "ok": true
      }
    ]
  },
  {
    "id": "q09",
    "fen": "W:Wa1K,We1,Wf2,Wa5,Wf6:Bb2,Bc7",
    "theme": "G‘alvir",
    "best": "a1:e5:b8",
    "options": [
      {
        "key": "A",
        "move": "a1:d4",
        "ok": false
      },
      {
        "key": "B",
        "move": "a1:e5:b8",
        "ok": true
      },
      {
        "key": "C",
        "move": "a1:c3",
        "ok": false
      }
    ]
  },
  {
    "id": "q10",
    "fen": "W:Wa1,Wc1,Wd2,We3,Wg3,Wd8K:Bb4,Bf6,Bc7",
    "theme": "Zarb",
    "best": "d8:a5:c3:g7",
    "options": [
      {
        "key": "A",
        "move": "d8:a5:c3:g7",
        "ok": true
      },
      {
        "key": "B",
        "move": "d8:a5:c3:h8",
        "ok": false
      },
      {
        "key": "C",
        "move": "d8:b6",
        "ok": false
      }
    ]
  },
  {
    "id": "q11",
    "fen": "W:Wc1,We1,Wh2,Wb8K:Bc3,Bh4,Bd6,Bg7,Bh8",
    "theme": "Damka yasash",
    "best": "b8:f4",
    "options": [
      {
        "key": "A",
        "move": "b8:e5:a1",
        "ok": false
      },
      {
        "key": "B",
        "move": "b8:e5:b2",
        "ok": false
      },
      {
        "key": "C",
        "move": "b8:f4",
        "ok": true
      }
    ]
  },
  {
    "id": "q12",
    "fen": "W:Wc1,We1,Wg1,Wh2,Wa3,Wb8K:Ba1K,Bf6,Bc7,Bf8,Bh8",
    "theme": "Damka yasash",
    "best": "b8:f4",
    "options": [
      {
        "key": "A",
        "move": "b8:e5:g7",
        "ok": false
      },
      {
        "key": "B",
        "move": "b8:f4",
        "ok": true
      },
      {
        "key": "C",
        "move": "b8:d6",
        "ok": false
      }
    ]
  },
  {
    "id": "q13",
    "fen": "W:Wg1,Wf2,Wc3,We3,Wd4,Wf4,Wb8K:Ba3,Bh4,Bc5,Bg5,Bh6,Bc7,Bd8",
    "theme": "Aniq yurish",
    "best": "d4:b6",
    "options": [
      {
        "key": "A",
        "move": "d4:b6",
        "ok": true
      },
      {
        "key": "B",
        "move": "b8:d6:b4",
        "ok": false
      },
      {
        "key": "C",
        "move": "b8:e5",
        "ok": false
      }
    ]
  },
  {
    "id": "q14",
    "fen": "W:Wh2,Wa3,Wh4,Wa5,Wa7K:Be1K,Bd4,Bf4,Bh6",
    "theme": "Damka yasash",
    "best": "a7:g1",
    "options": [
      {
        "key": "A",
        "move": "a7:e3:g5",
        "ok": false
      },
      {
        "key": "B",
        "move": "a7:f2",
        "ok": false
      },
      {
        "key": "C",
        "move": "a7:g1",
        "ok": true
      }
    ]
  },
  {
    "id": "q15",
    "fen": "W:Wa1,We1,Wb2,Wd2,Wh2,Wa3,Wh8K:Bd6,Bf6,Bh6,Ba7,Bb8,Bd8,Bf8",
    "theme": "Damka yasash",
    "best": "h8:c3",
    "options": [
      {
        "key": "A",
        "move": "h8:e5:c7",
        "ok": false
      },
      {
        "key": "B",
        "move": "h8:c3",
        "ok": true
      },
      {
        "key": "C",
        "move": "h8:d4",
        "ok": false
      }
    ]
  },
  {
    "id": "q16",
    "fen": "W:Wa1K,We1,Wf2,We3,Wf4:Ba3,Bd4,Bh4,Bg5,Bh6,Be7",
    "theme": "Damka yasash",
    "best": "a1:h8",
    "options": [
      {
        "key": "A",
        "move": "a1:h8",
        "ok": true
      },
      {
        "key": "B",
        "move": "a1:e5",
        "ok": false
      },
      {
        "key": "C",
        "move": "a1:f6:d8",
        "ok": false
      }
    ]
  },
  {
    "id": "q17",
    "fen": "W:Wc1,We1,Wg1,Wd2,Wh2,Wb8K:Bc3,Ba5,Bb6,Bd6,Bh6,Bd8,Bh8",
    "theme": "Aniq yurish",
    "best": "d2:b4",
    "options": [
      {
        "key": "A",
        "move": "b8:e5:a1",
        "ok": false
      },
      {
        "key": "B",
        "move": "b8:e5:b2",
        "ok": false
      },
      {
        "key": "C",
        "move": "d2:b4",
        "ok": true
      }
    ]
  },
  {
    "id": "q18",
    "fen": "W:Wc1,Wh2,Wg3,Wh4,Wc5,Wh6K:Ba1K,Bb6,Ba7,Bd8",
    "theme": "Aniq yurish",
    "best": "c5-d6",
    "options": [
      {
        "key": "A",
        "move": "c1-d2",
        "ok": false
      },
      {
        "key": "B",
        "move": "c5-d6",
        "ok": true
      },
      {
        "key": "C",
        "move": "c1-b2",
        "ok": false
      }
    ]
  },
  {
    "id": "q19",
    "fen": "W:Wc1,Wg1,Wh2,Wc3,Wh4:Ba5,Bc5,Be7",
    "theme": "Aniq yurish",
    "best": "h4-g5",
    "options": [
      {
        "key": "A",
        "move": "h4-g5",
        "ok": true
      },
      {
        "key": "B",
        "move": "c1-b2",
        "ok": false
      },
      {
        "key": "C",
        "move": "c1-d2",
        "ok": false
      }
    ]
  },
  {
    "id": "q20",
    "fen": "W:Wc1,We3,Wh4,Wa5K,Wg5,Wh6:Ba3,Bf8,Bh8K",
    "theme": "Aniq yurish",
    "best": "e3-f4",
    "options": [
      {
        "key": "A",
        "move": "e3-d4",
        "ok": false
      },
      {
        "key": "B",
        "move": "a5-b4",
        "ok": false
      },
      {
        "key": "C",
        "move": "e3-f4",
        "ok": true
      }
    ]
  },
  {
    "id": "q21",
    "fen": "W:Wc1,Wh6,Wh8K:Ba3,Ba5,Bf6K,Bf8",
    "theme": "Tuzoq",
    "best": "h8:c3",
    "options": [
      {
        "key": "A",
        "move": "h8:b2",
        "ok": false
      },
      {
        "key": "B",
        "move": "h8:c3",
        "ok": true
      },
      {
        "key": "C",
        "move": "h8:a1",
        "ok": false
      }
    ]
  },
  {
    "id": "q22",
    "fen": "W:Wa1K,Wg7:Bg1K,Bb2K",
    "theme": "Tuzoq",
    "best": "a1:c3",
    "options": [
      {
        "key": "A",
        "move": "a1:c3",
        "ok": true
      },
      {
        "key": "B",
        "move": "a1:d4",
        "ok": false
      },
      {
        "key": "C",
        "move": "a1:e5",
        "ok": false
      }
    ]
  },
  {
    "id": "q23",
    "fen": "W:Wc1,We1,Wd4,Wh4,Wh6:Bd2,Ba3,Ba5,Be5,Bd6,Bf8",
    "theme": "Tuzoq",
    "best": "d4:f6",
    "options": [
      {
        "key": "A",
        "move": "c1:e3",
        "ok": false
      },
      {
        "key": "B",
        "move": "e1:c3",
        "ok": false
      },
      {
        "key": "C",
        "move": "d4:f6",
        "ok": true
      }
    ]
  },
  {
    "id": "q24",
    "fen": "W:Wh2K,Wa7:Ba3K,Bf4K",
    "theme": "Tuzoq",
    "best": "h2:e5",
    "options": [
      {
        "key": "A",
        "move": "h2:c7",
        "ok": false
      },
      {
        "key": "B",
        "move": "h2:e5",
        "ok": true
      },
      {
        "key": "C",
        "move": "h2:b8",
        "ok": false
      }
    ]
  },
  {
    "id": "q25",
    "fen": "W:Wg3,Wh4,Wh6K:Ba3,Be5,Be7,Bg7",
    "theme": "Zarb",
    "best": "h6:f8:d6:f4",
    "options": [
      {
        "key": "A",
        "move": "h6:f8:d6:f4",
        "ok": true
      },
      {
        "key": "B",
        "move": "h6:f8:b4",
        "ok": false
      },
      {
        "key": "C",
        "move": "h6:f8:c5",
        "ok": false
      }
    ]
  },
  {
    "id": "q26",
    "fen": "W:Wc1,Wg3,Wh8K:Bb2,Ba5,Be5",
    "theme": "Kombinatsiya",
    "best": "c1:a3",
    "options": [
      {
        "key": "A",
        "move": "h8:c3:a1",
        "ok": false
      },
      {
        "key": "B",
        "move": "h8:d4:a1",
        "ok": false
      },
      {
        "key": "C",
        "move": "c1:a3",
        "ok": true
      }
    ]
  },
  {
    "id": "q27",
    "fen": "W:Wa1,We1,Wf2,Wa3K,Wf4:Bc3,Bb4,Bg5,Bh8",
    "theme": "Kombinatsiya",
    "best": "f4:h6",
    "options": [
      {
        "key": "A",
        "move": "a3:d6",
        "ok": false
      },
      {
        "key": "B",
        "move": "f4:h6",
        "ok": true
      },
      {
        "key": "C",
        "move": "a3:c5",
        "ok": false
      }
    ]
  },
  {
    "id": "q28",
    "fen": "W:We1,Wg1,Wf2,Wh2K,Wc3,Wb4:Bg3,Ba5,Bg5,Bf6",
    "theme": "Kombinatsiya",
    "best": "f2:h4",
    "options": [
      {
        "key": "A",
        "move": "f2:h4",
        "ok": true
      },
      {
        "key": "B",
        "move": "h2:b8",
        "ok": false
      },
      {
        "key": "C",
        "move": "h2:c7",
        "ok": false
      }
    ]
  },
  {
    "id": "q29",
    "fen": "W:Wc1,Wg1,Wa3,Wf4:Bc5",
    "theme": "Kombinatsiya",
    "best": "f4-e5",
    "options": [
      {
        "key": "A",
        "move": "f4-g5",
        "ok": false
      },
      {
        "key": "B",
        "move": "a3-b4",
        "ok": false
      },
      {
        "key": "C",
        "move": "f4-e5",
        "ok": true
      }
    ]
  },
  {
    "id": "q30",
    "fen": "W:Wc1,We3,Wg3,Wh4K,Wa5:Bh6,Bg7",
    "theme": "Kombinatsiya",
    "best": "g3-f4",
    "options": [
      {
        "key": "A",
        "move": "c1-b2",
        "ok": false
      },
      {
        "key": "B",
        "move": "g3-f4",
        "ok": true
      },
      {
        "key": "C",
        "move": "a5-b6",
        "ok": false
      }
    ]
  }
];
