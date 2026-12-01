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

const DYNAMIC_RAW_LINK_CUTOFF = 0.41;
const DYNAMIC_MAX_DIRECT_COSINE = 0.22;
const DYNAMIC_MIN_NEIGHBORS = 20;
const FREQ_BAND_START = 250;
const FREQ_BAND_END = 4500;

const DYNAMIC_STOPWORDS = new Set([
  'bila', 'nyaris', 'betul', 'beda', 'ikut', 'harus', 'masih', 'sangat', 'semua',
  'setiap', 'antara', 'tanpa', 'namun', 'tetapi', 'karena', 'dengan', 'untuk',
  'dalam', 'tidak', 'bukan', 'sudah', 'belum', 'hanya', 'lebih', 'paling',
  'sendiri', 'lainnya', 'sejak', 'selama', 'hingga', 'sampai', 'yaitu', 'yakni',
  'bahwa', 'kalau', 'ketika', 'seperti', 'adalah', 'sebagai', 'tersebut',
  'melalui', 'menurut', 'terhadap', 'bahkan', 'justru', 'saja', 'agar', 'supaya',
  'walau', 'meski', 'cukup', 'sering', 'hampir', 'terus', 'langsung', 'besar',
  'kecil', 'tinggi', 'rendah', 'lama', 'cepat', 'dekat', 'jauh', 'baik', 'buruk',
  'benar', 'salah', 'baru', 'lain', 'sama', 'banyak', 'sedikit', 'utama', 'umum',
  'khusus', 'resmi', 'asli', 'jelas', 'tepat', 'beliau', 'engkau', 'kalian',
  'siapa', 'kapan', 'dimana', 'kemana', 'kenapa', 'berapa',
]);

const BAD_PREFIXES = [
  'meng', 'meny', 'mem', 'men', 'ber', 'ter', 'per', 'pen', 'pem', 'peng', 'peny', 'di', 'ke', 'se',
];

const BAD_SUFFIXES = ['nya', 'kan', 'lah', 'kah', 'pun'];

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

function hashString32(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isGoodDynamicWord(w: string): boolean {
  if (w.length < 4 || w.length > 9) return false;
  for (let i = 0; i < w.length; i++) {
    const c = w.charCodeAt(i);
    if (c < 97 || c > 122) return false;
  }
  if (DYNAMIC_STOPWORDS.has(w)) return false;
  for (const p of BAD_PREFIXES) {
    if (w.startsWith(p)) return false;
  }
  for (const s of BAD_SUFFIXES) {
    if (w.endsWith(s)) return false;
  }
  return true;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}

export function pickDynamicPair(
  store: VectorStore,
  rng: () => number,
  excludePairKey?: string,
  minNeighbors = DYNAMIC_MIN_NEIGHBORS
): { start: string; end: string } {
  const n = store.count();
  if (n < 2) {
    throw new Error('Vector store too small for dynamic puzzle');
  }

  let bandStart = 0;
  let bandEnd = n;
  if (n >= 500) {
    bandStart = FREQ_BAND_START;
    bandEnd = Math.min(FREQ_BAND_END, n);
  }
  let bandLen = bandEnd - bandStart;
  if (bandLen < 2) {
    bandStart = 0;
    bandEnd = n;
    bandLen = n;
  }

  const neighborCache = new Map<string, number>();
  const candidates: string[] = [];
  const maxSampleAttempts = 1500;

  for (let attempt = 0; attempt < maxSampleAttempts && candidates.length < 36; attempt++) {
    const idx = bandStart + Math.floor(rng() * bandLen);
    const w = store.words[idx];
    if (!isGoodDynamicWord(w) || neighborCache.has(w)) {
      continue;
    }
    const cnt = store.countNeighborsAbove(w, DYNAMIC_RAW_LINK_CUTOFF);
    neighborCache.set(w, cnt);
    if (cnt >= minNeighbors) {
      candidates.push(w);
    }
  }

  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const a = candidates[i];
      const b = candidates[j];
      if (excludePairKey && pairKey(a, b) === excludePairKey) {
        continue;
      }
      const cos = store.cosine(a, b);
      if (cos !== null && cos < DYNAMIC_MAX_DIRECT_COSINE) {
        return { start: a, end: b };
      }
    }
  }

  // Fallback: pick any two distinct words if store is tiny/synthetic
  const i = Math.floor(rng() * n);
  let j = Math.floor(rng() * n);
  if (j === i) j = (i + 1) % n;
  return { start: store.words[i], end: store.words[j] };
}

export function getOfflineDailyPuzzle(
  store: VectorStore,
  now: Date = new Date()
): PuzzleResponse {
  const wib = new Date(now.getTime() + WIB_OFFSET_MS);
  const todayUtcMs = Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate());
  let daysSinceEpoch = Math.floor((todayUtcMs - EPOCH_UTC_DAY_MS) / 86400000);
  if (daysSinceEpoch < 0) daysSinceEpoch = 0;

  const dateStr = getWibDateString(now);
  const rng = mulberry32(hashString32(`linkata-offline-daily:${dateStr}`));
  const { start, end } = pickDynamicPair(store, rng);

  return {
    id: daysSinceEpoch + 1,
    start,
    end,
    mode: 'daily',
    number: daysSinceEpoch + 1,
    date: dateStr,
    maxWords: MAX_PLAYER_WORDS,
    linkThreshold: LINK_THRESHOLD,
    clueUnlockAt: DAILY_CLUE_UNLOCK_AT,
    source: 'offline',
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
  readonly linkThreshold: number;
  private lastPracticePairKey?: string;

  constructor(store: VectorStore, linkThreshold = LINK_THRESHOLD) {
    this.store = store;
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

  randomPracticePuzzle(): PuzzleResponse {
    const { start, end } = pickDynamicPair(
      this.store,
      Math.random,
      this.lastPracticePairKey
    );
    this.lastPracticePairKey = pairKey(start, end);
    return {
      id: hashString32(`${start}:${end}:${Date.now()}`) % 1000000000 + 1,
      start,
      end,
      mode: 'practice',
      maxWords: MAX_PLAYER_WORDS,
      linkThreshold: this.linkThreshold,
      clueUnlockAt: PRACTICE_CLUE_UNLOCK_AT,
    };
  }
}
