import { useCallback, useEffect, useState } from 'react';

export interface DailyRecord {
  date: string;
  number: number;
  won: boolean;
  wordCount: number;
  pathHops: number;
}

export interface PlayerStats {
  played: number;
  won: number;
  currentStreak: number;
  bestStreak: number;
  bestWordCount: number | null;
  lastDailyDate: string | null;
  dailyHistory: Record<string, DailyRecord>;
}

const STATS_STORAGE_KEY = 'linkata:stats:v1';

const DEFAULT_STATS: PlayerStats = {
  played: 0,
  won: 0,
  currentStreak: 0,
  bestStreak: 0,
  bestWordCount: null,
  lastDailyDate: null,
  dailyHistory: {},
};

function loadStats(): PlayerStats {
  try {
    const raw = localStorage.getItem(STATS_STORAGE_KEY);
    if (!raw) return DEFAULT_STATS;
    const parsed = JSON.parse(raw) as Partial<PlayerStats>;
    return {
      ...DEFAULT_STATS,
      ...parsed,
      dailyHistory: parsed.dailyHistory ?? {},
    };
  } catch {
    return DEFAULT_STATS;
  }
}

function isConsecutiveDay(prevDate: string | null, nextDate: string): boolean {
  if (!prevDate) return false;
  const prev = new Date(`${prevDate}T00:00:00Z`);
  const next = new Date(`${nextDate}T00:00:00Z`);
  const diffDays = Math.round((next.getTime() - prev.getTime()) / 86400000);
  return diffDays === 1;
}

export function useStats() {
  const [stats, setStats] = useState<PlayerStats>(loadStats);

  useEffect(() => {
    try {
      localStorage.setItem(STATS_STORAGE_KEY, JSON.stringify(stats));
    } catch {
      // ignore storage quota errors
    }
  }, [stats]);

  const recordDailyResult = useCallback(
    (record: DailyRecord) => {
      setStats((prev) => {
        if (prev.dailyHistory[record.date]) {
          return prev;
        }
        const played = prev.played + 1;
        const won = prev.won + (record.won ? 1 : 0);
        let currentStreak = prev.currentStreak;
        if (record.won) {
          currentStreak = isConsecutiveDay(prev.lastDailyDate, record.date)
            ? prev.currentStreak + 1
            : 1;
        } else {
          currentStreak = 0;
        }
        const bestStreak = Math.max(prev.bestStreak, currentStreak);
        const bestWordCount =
          record.won &&
          (prev.bestWordCount === null || record.wordCount < prev.bestWordCount)
            ? record.wordCount
            : prev.bestWordCount;

        return {
          played,
          won,
          currentStreak,
          bestStreak,
          bestWordCount,
          lastDailyDate: record.won ? record.date : prev.lastDailyDate,
          dailyHistory: {
            ...prev.dailyHistory,
            [record.date]: record,
          },
        };
      });
    },
    []
  );

  const recordPracticeWin = useCallback((wordCount: number) => {
    setStats((prev) => ({
      ...prev,
      played: prev.played + 1,
      won: prev.won + 1,
      bestWordCount:
        prev.bestWordCount === null || wordCount < prev.bestWordCount
          ? wordCount
          : prev.bestWordCount,
    }));
  }, []);

  return {
    stats,
    recordDailyResult,
    recordPracticeWin,
  };
}
