import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiRequestError,
  evaluateBoard,
  fetchDailyPuzzle,
  fetchPracticePuzzle,
  requestClue,
} from '../api/client';
import { BoardState, ClueResponse, GameMode, PuzzleResponse } from '../types/game';
import { DailyRecord } from './useStats';

interface SavedSession {
  puzzle: PuzzleResponse;
  playerWords: string[];
  clueUsed: boolean;
}

function dailyStorageKey(date: string): string {
  return `linkata:daily:${date}`;
}

const PRACTICE_STORAGE_KEY = 'linkata:practice:v1';

function loadSession(key: string): SavedSession | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedSession;
    if (!parsed?.puzzle?.start || !parsed?.puzzle?.end || !Array.isArray(parsed.playerWords)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function saveSession(key: string, session: SavedSession): void {
  try {
    localStorage.setItem(key, JSON.stringify(session));
  } catch {
    // ignore storage errors
  }
}

interface UseGameOptions {
  onDailyFinish: (record: DailyRecord) => void;
  onPracticeWin: (wordCount: number) => void;
}

export function useGame({ onDailyFinish, onPracticeWin }: UseGameOptions) {
  const [mode, setMode] = useState<GameMode>('daily');
  const [puzzle, setPuzzle] = useState<PuzzleResponse | null>(null);
  const [board, setBoard] = useState<BoardState | null>(null);
  const [playerWords, setPlayerWords] = useState<string[]>([]);
  const [selectedWord, setSelectedWord] = useState<string | null>(null);
  const [lastAddedWord, setLastAddedWord] = useState<string | null>(null);
  const [clueUsed, setClueUsed] = useState(false);
  const [lastClue, setLastClue] = useState<ClueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [clueLoading, setClueLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showEndModal, setShowEndModal] = useState(false);

  const recordedPracticeWinRef = useRef<string | null>(null);

  const syncBoard = useCallback(async (pz: PuzzleResponse, words: string[]) => {
    const evaluated = await evaluateBoard(pz.start, pz.end, words);
    setBoard(evaluated);
    return evaluated;
  }, []);

  const loadMode = useCallback(
    async (targetMode: GameMode, forceNewPractice = false) => {
      setLoading(true);
      setError(null);
      setSelectedWord(null);
      setLastAddedWord(null);
      setLastClue(null);
      setShowEndModal(false);

      try {
        if (targetMode === 'daily') {
          const daily = await fetchDailyPuzzle();
          const key = dailyStorageKey(daily.date || 'today');
          const saved = loadSession(key);
          const words =
            saved &&
            saved.puzzle.start === daily.start &&
            saved.puzzle.end === daily.end
              ? saved.playerWords
              : [];
          const wasClueUsed = saved?.clueUsed ?? false;

          setPuzzle(daily);
          setPlayerWords(words);
          setClueUsed(wasClueUsed);
          const evaluated = await syncBoard(daily, words);
          if (evaluated.won || evaluated.lost) {
            setShowEndModal(true);
          }
        } else {
          const saved = !forceNewPractice ? loadSession(PRACTICE_STORAGE_KEY) : null;
          if (saved && !forceNewPractice) {
            setPuzzle(saved.puzzle);
            setPlayerWords(saved.playerWords);
            setClueUsed(saved.clueUsed);
            const evaluated = await syncBoard(saved.puzzle, saved.playerWords);
            if (evaluated.won || evaluated.lost) {
              setShowEndModal(true);
            }
          } else {
            const excludeId = saved?.puzzle.id;
            const practice = await fetchPracticePuzzle(excludeId);
            setPuzzle(practice);
            setPlayerWords([]);
            setClueUsed(false);
            saveSession(PRACTICE_STORAGE_KEY, {
              puzzle: practice,
              playerWords: [],
              clueUsed: false,
            });
            await syncBoard(practice, []);
            recordedPracticeWinRef.current = null;
          }
        }
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Gagal memuat teka-teki. Periksa koneksi server.';
        setError(msg);
      } finally {
        setLoading(false);
      }
    },
    [syncBoard]
  );

  useEffect(() => {
    void loadMode(mode);
  }, [mode, loadMode]);

  const persistCurrent = useCallback(
    (pz: PuzzleResponse, words: string[], usedClue: boolean) => {
      const session: SavedSession = { puzzle: pz, playerWords: words, clueUsed: usedClue };
      if (pz.mode === 'daily') {
        saveSession(dailyStorageKey(pz.date || 'today'), session);
      } else {
        saveSession(PRACTICE_STORAGE_KEY, session);
      }
    },
    []
  );

  const addWord = useCallback(
    async (rawInput: string) => {
      if (!puzzle || !board || board.won || board.lost || submitting) return false;
      const cleaned = rawInput.trim().toLowerCase();
      if (!cleaned) return false;

      setSubmitting(true);
      setError(null);
      setLastClue(null);

      try {
        const nextWords = [...playerWords, cleaned];
        const evaluated = await evaluateBoard(puzzle.start, puzzle.end, nextWords);
        setPlayerWords(nextWords);
        setBoard(evaluated);
        setLastAddedWord(cleaned);
        setSelectedWord(cleaned);
        persistCurrent(puzzle, nextWords, clueUsed);

        if (evaluated.won || evaluated.lost) {
          setShowEndModal(true);
          if (puzzle.mode === 'daily' && puzzle.date && puzzle.number) {
            onDailyFinish({
              date: puzzle.date,
              number: puzzle.number,
              won: evaluated.won,
              wordCount: evaluated.playerWordCount,
              pathHops: Math.max(0, evaluated.shortestPath.length - 1),
            });
          } else if (puzzle.mode === 'practice' && evaluated.won) {
            const winKey = `${puzzle.id}:${puzzle.start}:${puzzle.end}:${evaluated.playerWordCount}`;
            if (recordedPracticeWinRef.current !== winKey) {
              recordedPracticeWinRef.current = winKey;
              onPracticeWin(evaluated.playerWordCount);
            }
          }
        }
        return true;
      } catch (err) {
        if (err instanceof ApiRequestError) {
          setError(err.message);
        } else {
          setError('Gagal memeriksa kata. Coba lagi.');
        }
        return false;
      } finally {
        setSubmitting(false);
      }
    },
    [puzzle, board, submitting, playerWords, clueUsed, persistCurrent, onDailyFinish, onPracticeWin]
  );

  const triggerClue = useCallback(async () => {
    if (!puzzle || !board || board.won || board.lost || clueLoading) return;
    setClueLoading(true);
    setError(null);
    try {
      const clue = await requestClue(puzzle.start, puzzle.end, playerWords, puzzle.mode);
      const nextWords = [...playerWords, clue.word];
      const evaluated = await evaluateBoard(puzzle.start, puzzle.end, nextWords);
      setPlayerWords(nextWords);
      setBoard(evaluated);
      setClueUsed(true);
      setLastClue(clue);
      setLastAddedWord(clue.word);
      setSelectedWord(clue.word);
      persistCurrent(puzzle, nextWords, true);

      if (evaluated.won || evaluated.lost) {
        setShowEndModal(true);
        if (puzzle.mode === 'daily' && puzzle.date && puzzle.number) {
          onDailyFinish({
            date: puzzle.date,
            number: puzzle.number,
            won: evaluated.won,
            wordCount: evaluated.playerWordCount,
            pathHops: Math.max(0, evaluated.shortestPath.length - 1),
          });
        } else if (puzzle.mode === 'practice' && evaluated.won) {
          onPracticeWin(evaluated.playerWordCount);
        }
      }
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setError(err.message);
      } else {
        setError('Gagal mengambil petunjuk.');
      }
    } finally {
      setClueLoading(false);
    }
  }, [puzzle, board, clueLoading, playerWords, persistCurrent, onDailyFinish, onPracticeWin]);

  const resetPractice = useCallback(async () => {
    if (!puzzle || puzzle.mode !== 'practice') return;
    setError(null);
    setSelectedWord(null);
    setLastAddedWord(null);
    setLastClue(null);
    setShowEndModal(false);
    setPlayerWords([]);
    setClueUsed(false);
    saveSession(PRACTICE_STORAGE_KEY, {
      puzzle,
      playerWords: [],
      clueUsed: false,
    });
    await syncBoard(puzzle, []);
  }, [puzzle, syncBoard]);

  const newPracticePuzzle = useCallback(() => {
    if (mode !== 'practice') {
      setMode('practice');
      return;
    }
    void loadMode('practice', true);
  }, [mode, loadMode]);

  return {
    mode,
    setMode,
    puzzle,
    board,
    playerWords,
    selectedWord,
    setSelectedWord,
    lastAddedWord,
    clueUsed,
    lastClue,
    loading,
    submitting,
    clueLoading,
    error,
    clearError: () => setError(null),
    showEndModal,
    setShowEndModal,
    addWord,
    triggerClue,
    resetPractice,
    newPracticePuzzle,
  };
}
