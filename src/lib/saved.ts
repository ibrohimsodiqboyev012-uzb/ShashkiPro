/* Saved games live in localStorage; only the newest ten are kept. */
export interface SavedGame {
  id: string;
  date: number;
  level: number;
  moves: string[];
  fens: string[];
  result: string | null;
}

const KEY = 'shashki.saved.v1';
const LIMIT = 10;

export function loadGames(): SavedGame[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedGame[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((g) => g && Array.isArray(g.moves) && Array.isArray(g.fens) && g.fens.length === g.moves.length + 1)
      .slice(0, LIMIT);
  } catch {
    return [];
  }
}

function persist(games: SavedGame[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(games));
  } catch {
    /* storage full or blocked: the session still works */
  }
  return games;
}

/** Adds a game to the front and drops the oldest one past the limit. */
export function pushGame(game: SavedGame): SavedGame[] {
  const next = [game, ...loadGames().filter((g) => g.id !== game.id)].slice(0, LIMIT);
  return persist(next);
}

export function removeGame(id: string): SavedGame[] {
  return persist(loadGames().filter((g) => g.id !== id));
}

export function clearGames(): SavedGame[] {
  return persist([]);
}

export { LIMIT };
