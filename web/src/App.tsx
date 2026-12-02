import { useEffect, useState } from 'react';
import { ArrowRight, Sparkles } from 'lucide-react';
import { fetchHealth } from './api/client';
import { GraphBoard } from './components/GraphBoard';
import { Header } from './components/Header';
import { HowToPlayModal } from './components/HowToPlayModal';
import { StatsModal } from './components/StatsModal';
import { WinModal } from './components/WinModal';
import { WordInput } from './components/WordInput';
import { WordInspector } from './components/WordInspector';
import { useGame } from './hooks/useGame';
import { useStats } from './hooks/useStats';

const ONBOARDING_KEY = 'linkata:seen-help:v1';
const THEME_KEY = 'linkata:theme:v1';

export function App() {
  const [dark, setDark] = useState(() => {
    try {
      return localStorage.getItem(THEME_KEY) === 'dark';
    } catch {
      return false;
    }
  });

  const [showHelp, setShowHelp] = useState(() => {
    try {
      return !localStorage.getItem(ONBOARDING_KEY);
    } catch {
      return true;
    }
  });

  const [showStats, setShowStats] = useState(false);
  const [vocabSize, setVocabSize] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    fetchHealth()
      .then((h) => {
        if (active) setVocabSize(h.vocabSize);
      })
      .catch(() => {
        // handled by useGame error state
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (dark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [dark]);

  const closeHelp = () => {
    setShowHelp(false);
    try {
      localStorage.setItem(ONBOARDING_KEY, '1');
    } catch {
      // ignore
    }
  };

  const { stats, recordDailyResult, recordPracticeWin } = useStats();
  const game = useGame({
    onDailyFinish: recordDailyResult,
    onPracticeWin: recordPracticeWin,
  });

  return (
    <div className="flex min-h-full flex-col bg-[#FAF8F4] text-stone-900 dark:bg-[#121216] dark:text-zinc-100">
      <Header
        mode={game.mode}
        puzzle={game.puzzle}
        onModeChange={game.setMode}
        onNewPractice={game.newPracticePuzzle}
        onResetPractice={() => void game.resetPractice()}
        onOpenHelp={() => setShowHelp(true)}
        onOpenStats={() => setShowStats(true)}
        dark={dark}
        onToggleDark={() => setDark((d) => !d)}
      />

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-3 px-4 py-3">
        {/* Target Banner */}
        {game.puzzle && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-stone-200/90 bg-white px-4 py-3 shadow-xs dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="rounded-full bg-teal-600 px-3.5 py-1 text-sm font-bold capitalize text-white shadow-xs">
                {game.puzzle.start}
              </span>
              <ArrowRight className="h-4 w-4 text-stone-400" />
              <span className="rounded-full bg-orange-600 px-3.5 py-1 text-sm font-bold capitalize text-white shadow-xs">
                {game.puzzle.end}
              </span>
              {game.puzzle.theme && (
                <span className="ml-1 hidden items-center gap-1 rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-600 dark:bg-zinc-800 dark:text-zinc-300 sm:inline-flex">
                  <Sparkles className="h-3 w-3 text-amber-500" />
                  {game.puzzle.theme}
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 text-xs text-stone-500 dark:text-zinc-400">
              <span>
                Ambang tautan:{' '}
                <strong className="font-mono-num text-stone-800 dark:text-zinc-200">
                  {Math.round(game.puzzle.linkThreshold * 100)}%
                </strong>
              </span>
              {game.board && (game.board.won || game.board.lost) && (
                <button
                  type="button"
                  onClick={() => game.setShowEndModal(true)}
                  className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  Lihat Ringkasan
                </button>
              )}
            </div>
          </div>
        )}

        {/* Board + Inspector */}
        <div className="grid flex-1 grid-cols-1 gap-3 lg:grid-cols-[1fr_290px]">
          <div className="h-[480px] sm:h-[520px] lg:h-[540px]">
            {game.loading ? (
              <div className="flex h-full items-center justify-center rounded-2xl border border-stone-200 bg-white/80 text-sm font-medium text-stone-500 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-400">
                Memuat kamus &amp; papan kata...
              </div>
            ) : game.board ? (
              <GraphBoard
                nodes={game.board.nodes}
                edges={game.board.edges}
                selectedWord={game.selectedWord}
                lastAddedWord={game.lastAddedWord}
                won={game.board.won}
                onSelectWord={game.setSelectedWord}
              />
            ) : (
              <div className="flex h-full items-center justify-center rounded-2xl border border-rose-200 bg-rose-50/70 p-6 text-center text-sm text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300">
                {game.error || 'Gagal memuat permainan.'}
              </div>
            )}
          </div>

          <aside className="flex flex-col gap-3">
            <WordInspector
              selectedWord={game.selectedWord}
              nodes={game.board?.nodes ?? []}
              edges={game.board?.edges ?? []}
              onSelectWord={game.setSelectedWord}
            />

            {game.playerWords.length > 0 && (
              <div className="rounded-xl border border-stone-200/80 bg-white/80 p-3.5 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70">
                <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-stone-500 dark:text-zinc-400">
                  <span>Kata di Papan</span>
                  <span className="font-mono-num">{game.playerWords.length}</span>
                </div>
                <div className="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto">
                  {game.playerWords.map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => game.setSelectedWord(w)}
                      className={`rounded-full px-3 py-1 text-xs font-medium capitalize transition sm:px-2.5 sm:py-0.5 ${
                        game.selectedWord === w
                          ? 'bg-stone-900 text-white dark:bg-teal-600'
                          : 'bg-stone-100 text-stone-700 hover:bg-stone-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700'
                      }`}
                    >
                      {w}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </aside>
        </div>

        {/* Input bar */}
        {game.puzzle && (
          <div className="pb-2">
            <WordInput
              wordCount={game.playerWords.length}
              maxWords={game.puzzle.maxWords}
              clueUnlockAt={game.puzzle.clueUnlockAt}
              clueUsed={game.clueUsed}
              clueLoading={game.clueLoading}
              lastClue={game.lastClue}
              submitting={game.submitting}
              disabled={Boolean(game.board?.won || game.board?.lost)}
              error={game.error}
              onClearError={game.clearError}
              onSubmit={game.addWord}
              onRequestClue={() => void game.triggerClue()}
            />
          </div>
        )}
        {vocabSize !== null && (
          <footer className="pb-1 text-center text-[11px] text-stone-400 dark:text-zinc-500">
            Berjalan lokal &amp; siap offline · Kamus{' '}
            <span className="font-mono-num">
              {vocabSize.toLocaleString('id-ID')}
            </span>{' '}
            kata KBBI
          </footer>
        )}
      </main>

      <HowToPlayModal open={showHelp} onClose={closeHelp} />
      <StatsModal open={showStats} stats={stats} onClose={() => setShowStats(false)} />

      {game.puzzle && game.board && (
        <WinModal
          open={game.showEndModal}
          puzzle={game.puzzle}
          board={game.board}
          onClose={() => game.setShowEndModal(false)}
          onNewPractice={game.newPracticePuzzle}
          onSwitchToPractice={() => game.setMode('practice')}
        />
      )}
    </div>
  );
}

export default App;
