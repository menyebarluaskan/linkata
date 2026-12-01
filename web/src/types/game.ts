export type GameMode = 'daily' | 'practice';

export type NodeRole = 'start' | 'end' | 'player';

export type ClusterType = 'start' | 'end' | 'both' | 'none';

export interface PuzzleResponse {
  id: number;
  start: string;
  end: string;
  theme?: string;
  mode: GameMode;
  number?: number;
  date?: string;
  maxWords: number;
  linkThreshold: number;
  clueUnlockAt: number;
  source?: 'feed' | 'offline' | 'server';
}

export interface BoardNode {
  word: string;
  role: NodeRole;
  cluster: ClusterType;
  degree: number;
  onPath: boolean;
}

export interface BoardEdge {
  source: string;
  target: string;
  score: number; // 0..1 calibrated similarity
  onPath: boolean;
}

export interface BoardState {
  startWord: string;
  endWord: string;
  nodes: BoardNode[];
  edges: BoardEdge[];
  won: boolean;
  lost: boolean;
  playerWordCount: number;
  maxPlayerWords: number;
  linkThreshold: number;
  shortestPath: string[];
  avgPathStrength: number;
  totalEdges: number;
}

export interface ClueResponse {
  word: string;
  connectsTo: string;
  score: number;
}

export interface HealthResponse {
  status: string;
  vocabSize: number;
  puzzleCount: number;
}

export interface ApiError {
  error: string;
  code: string;
}
