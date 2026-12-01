import {
  BoardEdge,
  BoardNode,
  BoardState,
  ClueResponse,
  ClusterType,
  GameMode,
  NodeRole,
  PuzzleResponse,
} from '../types/game';
import { VectorStore } from './vectorStore';

export const MAX_PLAYER_WORDS = 50;
export const LINK_THRESHOLD = 0.4;
export const MAX_LINKS_PER_WORD = 5;
export const DAILY_CLUE_UNLOCK_AT = 25;
export const PRACTICE_CLUE_UNLOCK_AT = 15;

export interface CuratedPuzzle {
  id: number;
  start: string;
  end: string;
  theme?: string;
}

export class EngineValidationError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'EngineValidationError';
    this.code = code;
    this.status = status;
  }
}

export function calibrateScore(rawCosine: number): number {
  if (rawCosine <= 0.12) return 0;
  if (rawCosine < 0.41) {
    return ((rawCosine - 0.12) / (0.41 - 0.12)) * 0.4;
  }
  if (rawCosine < 0.8) {
    return 0.4 + ((rawCosine - 0.41) / (0.8 - 0.41)) * 0.55;
  }
  if (rawCosine < 0.95) {
    return 0.95 + ((rawCosine - 0.8) / (0.95 - 0.8)) * 0.05;
  }
  return 1.0;
}

export function rawCutoffForCalibrated(cal: number): number {
  if (cal <= 0) return 0.12;
  if (cal <= 0.4) {
    return 0.12 + (cal / 0.4) * (0.41 - 0.12);
  }
  if (cal <= 0.95) {
    return 0.41 + ((cal - 0.4) / 0.55) * (0.8 - 0.41);
  }
  return 0.8;
}

const WIB_OFFSET_MS = 7 * 3600 * 1000;
const EPOCH_UTC_DAY_MS = Date.UTC(2026, 11, 1); // 2026-12-01 (month 11 = December)

export function getWibDateString(now: Date = new Date()): string {
  const wib = new Date(now.getTime() + WIB_OFFSET_MS);
  const y = wib.getUTCFullYear();
  const m = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const d = String(wib.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getOfflineDailyPuzzle(
  puzzles: CuratedPuzzle[],
  now: Date = new Date()
): PuzzleResponse {
  if (puzzles.length === 0) {
    throw new Error('No puzzles available');
  }
  const wib = new Date(now.getTime() + WIB_OFFSET_MS);
  const todayUtcMs = Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate());
  let daysSinceEpoch = Math.floor((todayUtcMs - EPOCH_UTC_DAY_MS) / 86400000);
  if (daysSinceEpoch < 0) daysSinceEpoch = 0;

  const idx = daysSinceEpoch % puzzles.length;
  const pz = puzzles[idx];
  return {
    id: pz.id,
    start: pz.start,
    end: pz.end,
    theme: pz.theme,
    mode: 'daily',
    number: daysSinceEpoch + 1,
    date: getWibDateString(now),
    maxWords: MAX_PLAYER_WORDS,
    linkThreshold: LINK_THRESHOLD,
    clueUnlockAt: DAILY_CLUE_UNLOCK_AT,
  };
}

interface NeighborScore {
  idx: number;
  score: number;
}

function bfsReachable(start: number, adj: NeighborScore[][]): boolean[] {
  const visited = new Array<boolean>(adj.length).fill(false);
  const queue: number[] = [start];
  visited[start] = true;
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    for (const nb of adj[cur]) {
      if (!visited[nb.idx]) {
        visited[nb.idx] = true;
        queue.push(nb.idx);
      }
    }
  }
  return visited;
}

function bestShortestPath(
  src: number,
  dst: number,
  adj: NeighborScore[][]
): { path: number[]; avgStrength: number } {
  const n = adj.length;
  const dist = new Array<number>(n).fill(-1);
  const bestSum = new Array<number>(n).fill(0);
  const parent = new Array<number>(n).fill(-1);

  dist[src] = 0;
  const queue: number[] = [src];
  let head = 0;

  while (head < queue.length) {
    const cur = queue[head++];
    if (dist[dst] !== -1 && dist[cur] >= dist[dst]) {
      continue;
    }
    for (const nb of adj[cur]) {
      const candDist = dist[cur] + 1;
      const candSum = bestSum[cur] + nb.score;
      if (dist[nb.idx] === -1) {
        dist[nb.idx] = candDist;
        bestSum[nb.idx] = candSum;
        parent[nb.idx] = cur;
        queue.push(nb.idx);
      } else if (dist[nb.idx] === candDist && candSum > bestSum[nb.idx]) {
        bestSum[nb.idx] = candSum;
        parent[nb.idx] = cur;
      }
    }
  }

  if (dist[dst] === -1) {
    return { path: [], avgStrength: 0 };
  }

  const path: number[] = [];
  for (let cur = dst; cur !== -1; cur = parent[cur]) {
    path.push(cur);
  }
  path.reverse();

  const hops = path.length - 1;
  if (hops <= 0) {
    return { path, avgStrength: 0 };
  }
  return { path, avgStrength: bestSum[dst] / hops };
}

export class GameEngine {
  readonly store: VectorStore;
  readonly puzzles: CuratedPuzzle[];
  readonly linkThreshold: number;

  constructor(
    store: VectorStore,
    puzzles: CuratedPuzzle[],
    linkThreshold = LINK_THRESHOLD
  ) {
    this.store = store;
    this.puzzles = puzzles;
    this.linkThreshold =
      linkThreshold > 0 && linkThreshold < 1 ? linkThreshold : LINK_THRESHOLD;
  }

  validateWord(word: string, existing: string[]): string {
    const norm = word.trim().toLowerCase();
    if (!norm) {
      throw new EngineValidationError('EMPTY_WORD', 'Masukkan kata terlebih dahulu.');
    }
    if (norm.length < 3 || norm.length > 15) {
      throw new EngineValidationError(
        'INVALID_LENGTH',
        'Kata harus terdiri dari 3–15 huruf.'
      );
    }
    for (let i = 0; i < norm.length; i++) {
      const code = norm.charCodeAt(i);
      if (code < 97 || code > 122) {
        throw new EngineValidationError(
          'INVALID_CHARS',
          'Gunakan huruf a–z saja (tanpa spasi, angka, atau tanda hubung).'
        );
      }
    }
    if (existing.includes(norm)) {
      throw new EngineValidationError(
        'DUPLICATE_WORD',
        'Kata tersebut sudah ada di papan.'
      );
    }
    if (!this.store.has(norm)) {
      throw new EngineValidationError(
        'UNKNOWN_WORD',
        'Kata tidak ditemukan dalam kamus Linkata.'
      );
    }
    return norm;
  }

  evaluateBoard(
    startWord: string,
    endWord: string,
    playerWords: string[]
  ): BoardState {
    const start = startWord.trim().toLowerCase();
    const end = endWord.trim().toLowerCase();
    if (!start || !end || start === end) {
      throw new EngineValidationError(
        'INVALID_PUZZLE',
        'Pasangan kata sasaran tidak valid.'
      );
    }
    if (!this.store.has(start) || !this.store.has(end)) {
      throw new EngineValidationError(
        'INVALID_PUZZLE',
        'Kata sasaran tidak tersedia di kamus.'
      );
    }
    if (playerWords.length > MAX_PLAYER_WORDS) {
      throw new EngineValidationError(
        'BOARD_FULL',
        `Papan sudah mencapai batas maksimal ${MAX_PLAYER_WORDS} kata.`
      );
    }

    const allWords: string[] = [start, end];
    const validPlayers: string[] = [];
    for (const pw of playerWords) {
      const norm = this.validateWord(pw, allWords);
      allWords.push(norm);
      validPlayers.push(norm);
    }

    const n = allWords.length;
    const qualifying: NeighborScore[][] = Array.from({ length: n }, () => []);
    const pairScores: Float32Array[] = Array.from(
      { length: n },
      () => new Float32Array(n)
    );

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const raw = this.store.cosine(allWords[i], allWords[j]);
        if (raw === null) continue;
        const cal = calibrateScore(raw);
        if (cal >= this.linkThreshold) {
          pairScores[i][j] = cal;
          pairScores[j][i] = cal;
          qualifying[i].push({ idx: j, score: cal });
          qualifying[j].push({ idx: i, score: cal });
        }
      }
    }

    // Retain top 5 strongest qualifying neighbors per node.
    const topSelected: Set<number>[] = Array.from({ length: n }, () => new Set());
    for (let i = 0; i < n; i++) {
      qualifying[i].sort((a, b) => {
        if (a.score !== b.score) return b.score - a.score;
        return a.idx - b.idx;
      });
      const limit = Math.min(MAX_LINKS_PER_WORD, qualifying[i].length);
      for (let k = 0; k < limit; k++) {
        topSelected[i].add(qualifying[i][k].idx);
      }
    }

    const adj: NeighborScore[][] = Array.from({ length: n }, () => []);
    const rawEdges: Array<{ u: number; v: number; score: number }> = [];
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (topSelected[i].has(j) || topSelected[j].has(i)) {
          const score = pairScores[i][j];
          adj[i].push({ idx: j, score });
          adj[j].push({ idx: i, score });
          rawEdges.push({ u: i, v: j, score });
        }
      }
    }

    const reachStart = bfsReachable(0, adj);
    const reachEnd = bfsReachable(1, adj);

    const { path: shortestIdx, avgStrength } = bestShortestPath(0, 1, adj);
    const won = shortestIdx.length >= 2;
    const lost = !won && validPlayers.length >= MAX_PLAYER_WORDS;

    const onPathNode = new Array<boolean>(n).fill(false);
    const shortestWords: string[] = [];
    const onPathEdge = new Set<string>();
    for (let pos = 0; pos < shortestIdx.length; pos++) {
      const idx = shortestIdx[pos];
      onPathNode[idx] = true;
      shortestWords.push(allWords[idx]);
      if (pos > 0) {
        let a = shortestIdx[pos - 1];
        let b = idx;
        if (a > b) [a, b] = [b, a];
        onPathEdge.add(`${a}:${b}`);
      }
    }

    const nodes: BoardNode[] = [];
    for (let i = 0; i < n; i++) {
      let role: NodeRole = 'player';
      if (i === 0) role = 'start';
      else if (i === 1) role = 'end';

      let cluster: ClusterType = 'none';
      if (reachStart[i] && reachEnd[i]) cluster = 'both';
      else if (reachStart[i]) cluster = 'start';
      else if (reachEnd[i]) cluster = 'end';

      nodes.push({
        word: allWords[i],
        role,
        cluster,
        degree: adj[i].length,
        onPath: onPathNode[i],
      });
    }

    const edges: BoardEdge[] = rawEdges.map((re) => {
      let a = re.u;
      let b = re.v;
      if (a > b) [a, b] = [b, a];
      return {
        source: allWords[re.u],
        target: allWords[re.v],
        score: re.score,
        onPath: onPathEdge.has(`${a}:${b}`),
      };
    });

    return {
      startWord: start,
      endWord: end,
      nodes,
      edges,
      won,
      lost,
      playerWordCount: validPlayers.length,
      maxPlayerWords: MAX_PLAYER_WORDS,
      linkThreshold: this.linkThreshold,
      shortestPath: shortestWords,
      avgPathStrength: avgStrength,
      totalEdges: edges.length,
    };
  }

  computeClue(
    startWord: string,
    endWord: string,
    playerWords: string[],
    mode: GameMode
  ): ClueResponse {
    const state = this.evaluateBoard(startWord, endWord, playerWords);
    if (state.won) {
      throw new EngineValidationError('ALREADY_WON', 'Papan ini sudah terhubung!');
    }
    if (state.lost) {
      throw new EngineValidationError(
        'BOARD_FULL',
        'Batas kata pada papan ini sudah habis.'
      );
    }

    const unlockAt =
      mode === 'practice' ? PRACTICE_CLUE_UNLOCK_AT : DAILY_CLUE_UNLOCK_AT;
    if (state.playerWordCount < unlockAt) {
      throw new EngineValidationError(
        'CLUE_LOCKED',
        `Petunjuk terbuka setelah ${unlockAt} kata ditambahkan.`
      );
    }

    const startCluster: string[] = [];
    const endCluster: string[] = [];
    const exclude: string[] = [];
    for (const node of state.nodes) {
      exclude.push(node.word);
      if (node.cluster === 'start') startCluster.push(node.word);
      else if (node.cluster === 'end') endCluster.push(node.word);
    }
    if (startCluster.length === 0) startCluster.push(state.startWord);
    if (endCluster.length === 0) endCluster.push(state.endWord);

    const rawMin = rawCutoffForCalibrated(this.linkThreshold);
    const clue = this.store.findBridgeClue(
      startCluster,
      endCluster,
      exclude,
      rawMin
    );
    if (!clue) {
      throw new EngineValidationError(
        'NO_CLUE_FOUND',
        'Tidak dapat menemukan kata petunjuk yang cocok saat ini.'
      );
    }

    return {
      word: clue.word,
      connectsTo: clue.bestAnchor,
      score: calibrateScore(clue.anchorSim),
    };
  }

  randomPracticePuzzle(excludeId?: number): PuzzleResponse {
    if (this.puzzles.length === 0) {
      throw new Error('No practice puzzles available');
    }
    let chosen = this.puzzles[Math.floor(Math.random() * this.puzzles.length)];
    if (this.puzzles.length > 1 && excludeId) {
      for (let i = 0; i < 8; i++) {
        const cand =
          this.puzzles[Math.floor(Math.random() * this.puzzles.length)];
        if (cand.id !== excludeId) {
          chosen = cand;
          break;
        }
      }
    }
    return {
      id: chosen.id,
      start: chosen.start,
      end: chosen.end,
      theme: chosen.theme,
      mode: 'practice',
      maxWords: MAX_PLAYER_WORDS,
      linkThreshold: this.linkThreshold,
      clueUnlockAt: PRACTICE_CLUE_UNLOCK_AT,
    };
  }
}
