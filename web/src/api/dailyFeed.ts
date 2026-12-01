import {
  DAILY_CLUE_UNLOCK_AT,
  LINK_THRESHOLD,
  MAX_PLAYER_WORDS,
  getWibDateString,
} from '../engine/gameEngine';
import { PuzzleResponse } from '../types/game';

interface FeedPuzzleEntry {
  id: number;
  number: number;
  date: string;
  start: string;
  end: string;
  theme?: string;
}

interface ScheduleFeed {
  updatedAt?: string;
  timezone?: string;
  puzzles?: FeedPuzzleEntry[];
}

const FEED_CACHE_KEY = 'linkata:daily-feed-cache:v1';
const FEED_TIMEOUT_MS = 4000;

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal, cache: 'no-cache' });
  } finally {
    clearTimeout(timer);
  }
}

function toDailyResponse(entry: FeedPuzzleEntry): PuzzleResponse {
  return {
    id: entry.id,
    start: entry.start,
    end: entry.end,
    theme: entry.theme,
    mode: 'daily',
    number: entry.number,
    date: entry.date,
    maxWords: MAX_PLAYER_WORDS,
    linkThreshold: LINK_THRESHOLD,
    clueUnlockAt: DAILY_CLUE_UNLOCK_AT,
    source: 'feed',
  };
}

function loadCachedSchedule(): FeedPuzzleEntry[] {
  try {
    const raw = localStorage.getItem(FEED_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as FeedPuzzleEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCachedSchedule(entries: FeedPuzzleEntry[]): void {
  try {
    localStorage.setItem(FEED_CACHE_KEY, JSON.stringify(entries));
  } catch {
    // ignore storage errors
  }
}

function matchDate(entries: FeedPuzzleEntry[], targetDate: string): FeedPuzzleEntry | undefined {
  return entries.find((e) => e.date === targetDate && Boolean(e.start) && Boolean(e.end));
}

export async function fetchRemoteDailyPuzzle(): Promise<PuzzleResponse | null> {
  const todayWib = getWibDateString();
  const configuredUrl = import.meta.env.VITE_DAILY_FEED_URL?.trim();

  const candidateUrls: string[] = [];
  if (configuredUrl) {
    candidateUrls.push(configuredUrl);
  } else {
    candidateUrls.push(
      new URL('schedule.json', document.baseURI).href,
      new URL('daily.json', document.baseURI).href
    );
  }

  for (const url of candidateUrls) {
    try {
      const res = await fetchWithTimeout(url, FEED_TIMEOUT_MS);
      if (!res.ok) continue;
      const data = (await res.json()) as ScheduleFeed | FeedPuzzleEntry;

      if (Array.isArray((data as ScheduleFeed).puzzles)) {
        const entries = (data as ScheduleFeed).puzzles!;
        saveCachedSchedule(entries);
        const found = matchDate(entries, todayWib);
        if (found) return toDailyResponse(found);
      } else if ((data as FeedPuzzleEntry).date && (data as FeedPuzzleEntry).start) {
        const single = data as FeedPuzzleEntry;
        const cached = loadCachedSchedule().filter((e) => e.date !== single.date);
        saveCachedSchedule([...cached, single].slice(-14));
        if (single.date === todayWib) {
          return toDailyResponse(single);
        }
      }
    } catch {
      // try next feed candidate or fall back to cache/offline
    }
  }

  const cachedHit = matchDate(loadCachedSchedule(), todayWib);
  if (cachedHit) {
    return toDailyResponse(cachedHit);
  }

  return null;
}
