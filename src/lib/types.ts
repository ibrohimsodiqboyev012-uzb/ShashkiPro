export interface Puzzle {
  id: string;
  fen: string;
  best: string;
  line: string[];
  level: number;
  theme: string;
  score: number;
  ply: number;
  caps: number;
  src: { w: string; b: string; elo: number; date: string; event: string; site: string };
}

export interface ClassicOpening {
  id: string;
  name: string;
  uz: string;
  moves: string;
  idea: string;
  fen: string;
  cover: number;
  valid: boolean;
  plies: number;
}

export interface TreeEdge {
  n: number;
  w: number;
  d: number;
  b: number;
  fen: string;
}

export interface TreeNode {
  fen: string;
  games: number;
  moves: Record<string, TreeEdge>;
}

export interface OpeningsData {
  classic: ClassicOpening[];
  tree: Record<string, TreeNode>;
}

export interface EndgameStudy {
  id: string;
  title: string;
  fen: string;
  line: string;
  note: string;
  src: string;
  score: number;
  pieces: number;
}

export interface ArchiveGame {
  id: string;
  w: string;
  b: string;
  we: number;
  be: number;
  d: string;
  e: string;
  s: string;
  r: string;
  m: string[];
}

export interface Meta {
  generatedAt: string;
  source: string;
  games: number;
  positions: number;
  puzzles: number;
  puzzlesByLevel: number[];
  openings: number;
  openingPositions: number;
  endgames: number;
  archive: number;
  players: number;
}

export interface Lesson {
  id: string;
  white: string;
  black: string;
  date: string;
  event: string;
  moves: string[];
  startFen: string;
}
