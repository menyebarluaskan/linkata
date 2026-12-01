import {
  ApiError,
  BoardState,
  ClueResponse,
  GameMode,
  HealthResponse,
  PuzzleResponse,
} from '../types/game';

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
    const apiErr = data as ApiError | null;
    throw new ApiRequestError(
      apiErr?.error || `Permintaan gagal (${res.status})`,
      apiErr?.code || 'HTTP_ERROR',
      res.status
    );
  }

  return data as T;
}

export function fetchHealth(): Promise<HealthResponse> {
  return requestJSON<HealthResponse>('/api/health');
}

export function fetchDailyPuzzle(): Promise<PuzzleResponse> {
  return requestJSON<PuzzleResponse>('/api/puzzle/daily');
}

export function fetchPracticePuzzle(excludeId?: number): Promise<PuzzleResponse> {
  const q = excludeId ? `?exclude=${excludeId}` : '';
  return requestJSON<PuzzleResponse>(`/api/puzzle/practice${q}`);
}

export function evaluateBoard(
  startWord: string,
  endWord: string,
  playerWords: string[]
): Promise<BoardState> {
  return requestJSON<BoardState>('/api/board/evaluate', {
    method: 'POST',
    body: JSON.stringify({ startWord, endWord, playerWords }),
  });
}

export function requestClue(
  startWord: string,
  endWord: string,
  playerWords: string[],
  mode: GameMode
): Promise<ClueResponse> {
  return requestJSON<ClueResponse>('/api/board/clue', {
    method: 'POST',
    body: JSON.stringify({ startWord, endWord, playerWords, mode }),
  });
}
