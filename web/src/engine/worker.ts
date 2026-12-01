import { GameMode } from '../types/game';
import {
  EngineValidationError,
  GameEngine,
  getOfflineDailyPuzzle,
} from './gameEngine';
import { parseLKV1 } from './vectorStore';

type WorkerRequest =
  | { id: number; type: 'init'; payload: { vectorsUrl: string } }
  | { id: number; type: 'health' }
  | { id: number; type: 'offlineDaily' }
  | { id: number; type: 'randomPractice' }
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
          const vecRes = await fetch(req.payload.vectorsUrl);
          if (!vecRes.ok) {
            throw new Error(`Gagal mengunduh kamus vektor (${vecRes.status}).`);
          }
          const vecBuf = await vecRes.arrayBuffer();
          const store = parseLKV1(vecBuf);
          engine = new GameEngine(store);
        }
        workerScope.postMessage({
          id: req.id,
          ok: true,
          result: {
            status: 'ok',
            vocabSize: engine.store.count(),
            puzzleCount: 0,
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
            puzzleCount: 0,
          },
        });
        break;
      }

      case 'offlineDaily': {
        const eng = requireEngine();
        workerScope.postMessage({
          id: req.id,
          ok: true,
          result: getOfflineDailyPuzzle(eng.store),
        });
        break;
      }

      case 'randomPractice': {
        const eng = requireEngine();
        workerScope.postMessage({
          id: req.id,
          ok: true,
          result: eng.randomPracticePuzzle(),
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
