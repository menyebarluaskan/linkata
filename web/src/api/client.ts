import {
  BoardState,
  ClueResponse,
  GameMode,
  HealthResponse,
  PuzzleResponse,
} from '../types/game';
import { fetchRemoteDailyPuzzle } from './dailyFeed';

export class ApiRequestError extends Error {
  code: string;
  status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.code = code;
    this.status = status;
  }
}

export type EngineBootStatus = 'idle' | 'loading' | 'ready' | 'error';

type StatusListener = (status: EngineBootStatus) => void;

const backendMode =
  import.meta.env.VITE_BACKEND_MODE === 'http' ? 'http' : 'local';

// ---------- HTTP Mode (optional Go server backend) ----------

async function requestJSON<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      // ignore parse failure
    }
  }

  if (!res.ok) {
    const apiErr = data as { error?: string; code?: string } | null;
    throw new ApiRequestError(
      apiErr?.error || `Permintaan gagal (${res.status})`,
      apiErr?.code || 'HTTP_ERROR',
      res.status
    );
  }

  return data as T;
}

// ---------- Local Web Worker Mode (TS Int8Array Engine) ----------

interface WorkerSuccess {
  id: number;
  ok: true;
  result: unknown;
}

interface WorkerFailure {
  id: number;
  ok: false;
  error: string;
  code: string;
  status: number;
}

type WorkerResponse = WorkerSuccess | WorkerFailure;

let workerInstance: Worker | null = null;
let initPromise: Promise<HealthResponse> | null = null;
let nextReqId = 1;
let bootStatus: EngineBootStatus = 'idle';
const listeners = new Set<StatusListener>();
const pending = new Map<
  number,
  { resolve: (val: unknown) => void; reject: (err: Error) => void }
>();

function setBootStatus(status: EngineBootStatus) {
  bootStatus = status;
  for (const fn of listeners) {
    fn(status);
  }
}

export function subscribeEngineStatus(listener: StatusListener): () => void {
  listeners.add(listener);
  listener(bootStatus);
  return () => {
    listeners.delete(listener);
  };
}

function getWorker(): Worker {
  if (!workerInstance) {
    workerInstance = new Worker(new URL('../engine/worker.ts', import.meta.url), {
      type: 'module',
    });
    workerInstance.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.ok) {
        entry.resolve(msg.result);
      } else {
        entry.reject(new ApiRequestError(msg.error, msg.code, msg.status));
      }
    };
    workerInstance.onerror = (err) => {
      const errorObj = new Error(err.message || 'Worker gagal dijalankan.');
      for (const [, entry] of pending) {
        entry.reject(errorObj);
      }
      pending.clear();
      initPromise = null;
      setBootStatus('error');
    };
  }
  return workerInstance;
}

function callWorker<T>(type: string, payload?: unknown): Promise<T> {
  const worker = getWorker();
  const id = nextReqId++;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, {
      resolve: (val) => resolve(val as T),
      reject,
    });
    worker.postMessage({ id, type, payload });
  });
}

async function ensureWorkerReady(): Promise<HealthResponse> {
  if (initPromise) return initPromise;
  setBootStatus('loading');
  const vectorsUrl = new URL('vectors.lkv', document.baseURI).href;
  const puzzlesUrl = new URL('puzzles.json', document.baseURI).href;
  initPromise = callWorker<HealthResponse>('init', { vectorsUrl, puzzlesUrl })
    .then((res) => {
      setBootStatus('ready');
      return res;
    })
    .catch((err) => {
      initPromise = null;
      setBootStatus('error');
      throw err;
    });
  return initPromise;
}

// ---------- Public API (unchanged surface for hooks/UI) ----------

export async function fetchHealth(): Promise<HealthResponse> {
  if (backendMode === 'http') {
    return requestJSON<HealthResponse>('/api/health');
  }
  return ensureWorkerReady();
}

export async function fetchDailyPuzzle(): Promise<PuzzleResponse> {
  if (backendMode === 'http') {
    const res = await requestJSON<PuzzleResponse>('/api/puzzle/daily');
    return { ...res, source: 'server' };
  }

  // Boot the local engine in parallel with fetching today's GitHub Pages daily feed
  const [, remoteDaily] = await Promise.all([
    ensureWorkerReady(),
    fetchRemoteDailyPuzzle(),
  ]);
  if (remoteDaily) {
    return remoteDaily;
  }

  const offline = await callWorker<PuzzleResponse>('offlineDaily');
  return { ...offline, source: 'offline' };
}

export async function fetchPracticePuzzle(
  excludeId?: number
): Promise<PuzzleResponse> {
  if (backendMode === 'http') {
    const q = excludeId ? `?exclude=${excludeId}` : '';
    const res = await requestJSON<PuzzleResponse>(`/api/puzzle/practice${q}`);
    return { ...res, source: 'server' };
  }
  await ensureWorkerReady();
  return callWorker<PuzzleResponse>('randomPractice', { excludeId });
}

export async function evaluateBoard(
  startWord: string,
  endWord: string,
  playerWords: string[]
): Promise<BoardState> {
  if (backendMode === 'http') {
    return requestJSON<BoardState>('/api/board/evaluate', {
      method: 'POST',
      body: JSON.stringify({ startWord, endWord, playerWords }),
    });
  }
  await ensureWorkerReady();
  return callWorker<BoardState>('evaluateBoard', {
    startWord,
    endWord,
    playerWords,
  });
}

export async function requestClue(
  startWord: string,
  endWord: string,
  playerWords: string[],
  mode: GameMode
): Promise<ClueResponse> {
  if (backendMode === 'http') {
    return requestJSON<ClueResponse>('/api/board/clue', {
      method: 'POST',
      body: JSON.stringify({ startWord, endWord, playerWords, mode }),
    });
  }
  await ensureWorkerReady();
  return callWorker<ClueResponse>('computeClue', {
    startWord,
    endWord,
    playerWords,
    mode,
  });
}
