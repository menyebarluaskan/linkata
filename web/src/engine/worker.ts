import { GameMode } from '../types/game';
import {
  CuratedPuzzle,
  EngineValidationError,
  GameEngine,
  getOfflineDailyPuzzle,
} from './gameEngine';
import { parseLKV1 } from './vectorStore';

type WorkerRequest =
  | { id: number; type: 'init'; payload: { vectorsUrl: string; puzzlesUrl: string } }
  | { id: number; type: 'health' }
  | { id: number; type: 'offlineDaily' }
  | { id: number; type: 'randomPractice'; payload: { excludeId?: number } }
  | {
      id: number;
      type: 'evaluateBoard';
      payload: { startWord: string; endWord: string; playerWords: string[] };
    }
  | {
      id: number;
      type: 'computeClue';
      payload: {
        startWord: string;
        endWord: string;
        playerWords: string[];
        mode: GameMode;
      };
    };

interface WorkerGlobalLike {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
}

const workerScope = self as unknown as WorkerGlobalLike;

let engine: GameEngine | null = null;
let puzzles: CuratedPuzzle[] = [];

function requireEngine(): GameEngine {
  if (!engine) {
    throw new Error('Mesin kamus belum siap.');
  }
  return engine;
}

workerScope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    switch (req.type) {
      case 'init': {
        if (!engine) {
          const [vecRes, puzRes] = await Promise.all([
            fetch(req.payload.vectorsUrl),
            fetch(req.payload.puzzlesUrl),
          ]);
          if (!vecRes.ok) {
            throw new Error(`Gagal mengunduh kamus vektor (${vecRes.status}).`);
          }
          if (!puzRes.ok) {
            throw new Error(`Gagal mengunduh daftar teka-teki (${puzRes.status}).`);
          }
          const [vecBuf, puzJson] = await Promise.all([
            vecRes.arrayBuffer(),
            puzRes.json() as Promise<CuratedPuzzle[]>,
          ]);
          const store = parseLKV1(vecBuf);
          puzzles = puzJson;
          engine = new GameEngine(store, puzzles);
        }
        workerScope.postMessage({
          id: req.id,
          ok: true,
          result: {
            status: 'ok',
            vocabSize: engine.store.count(),
            puzzleCount: engine.puzzles.length,
          },
        });
        break;
      }

      case 'health': {
        const eng = requireEngine();
        workerScope.postMessage({
          id: req.id,
          ok: true,
          result: {
            status: 'ok',
            vocabSize: eng.store.count(),
            puzzleCount: eng.puzzles.length,
          },
        });
        break;
      }

      case 'offlineDaily': {
        requireEngine();
        workerScope.postMessage({
          id: req.id,
          ok: true,
          result: getOfflineDailyPuzzle(puzzles),
        });
        break;
      }

      case 'randomPractice': {
        const eng = requireEngine();
        workerScope.postMessage({
          id: req.id,
          ok: true,
          result: eng.randomPracticePuzzle(req.payload.excludeId),
        });
        break;
      }

      case 'evaluateBoard': {
        const eng = requireEngine();
        const state = eng.evaluateBoard(
          req.payload.startWord,
          req.payload.endWord,
          req.payload.playerWords
        );
        workerScope.postMessage({
          id: req.id,
          ok: true,
          result: state,
        });
        break;
      }

      case 'computeClue': {
        const eng = requireEngine();
        const clue = eng.computeClue(
          req.payload.startWord,
          req.payload.endWord,
          req.payload.playerWords,
          req.payload.mode
        );
        workerScope.postMessage({
          id: req.id,
          ok: true,
          result: clue,
        });
        break;
      }
    }
  } catch (err) {
    if (err instanceof EngineValidationError) {
      workerScope.postMessage({
        id: req.id,
        ok: false,
        error: err.message,
        code: err.code,
        status: err.status,
      });
      return;
    }
    workerScope.postMessage({
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : 'Terjadi kesalahan pada mesin lokal.',
      code: 'WORKER_ERROR',
      status: 500,
    });
  }
};
