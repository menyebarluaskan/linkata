import { BarChart3, HelpCircle, Moon, RefreshCw, Shuffle, Sun } from 'lucide-react';
import { GameMode, PuzzleResponse } from '../types/game';

interface HeaderProps {
  mode: GameMode;
  puzzle: PuzzleResponse | null;
  onModeChange: (mode: GameMode) => void;
  onNewPractice: () => void;
  onResetPractice: () => void;
  onOpenHelp: () => void;
  onOpenStats: () => void;
  dark: boolean;
  onToggleDark: () => void;
}

export function Header({
  mode,
  puzzle,
  onModeChange,
  onNewPractice,
  onResetPractice,
  onOpenHelp,
  onOpenStats,
  dark,
  onToggleDark,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-20 border-b border-stone-200/80 bg-[#FAF8F4]/90 backdrop-blur-md dark:border-zinc-800 dark:bg-[#121216]/90">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2.5">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-teal-600 to-orange-500 text-sm font-extrabold text-white shadow-sm">
              L
            </span>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight text-stone-900 dark:text-zinc-100 leading-none">
                Linkata
              </h1>
              <p className="hidden text-[11px] font-medium text-stone-500 dark:text-zinc-400 sm:block">
                Hubungkan makna kata
              </p>
            </div>
          </div>

          <div className="ml-2 flex rounded-lg border border-stone-200 bg-stone-100/80 p-0.5 dark:border-zinc-800 dark:bg-zinc-900">
            <button
              type="button"
              onClick={() => onModeChange('daily')}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                mode === 'daily'
                  ? 'bg-white text-stone-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-stone-600 hover:text-stone-900 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              {puzzle?.mode === 'daily' && puzzle.number ? `Harian #${puzzle.number}` : 'Harian'}
            </button>
            <button
              type="button"
              onClick={() => onModeChange('practice')}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                mode === 'practice'
                  ? 'bg-white text-stone-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100'
                  : 'text-stone-600 hover:text-stone-900 dark:text-zinc-400 dark:hover:text-zinc-200'
              }`}
            >
              Latihan
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {mode === 'practice' && (
            <>
              <button
                type="button"
                onClick={onResetPractice}
                title="Ulangi papan ini"
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition hover:bg-stone-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Ulangi</span>
              </button>
              <button
                type="button"
                onClick={onNewPractice}
                title="Teka-teki acak baru"
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-teal-700"
              >
                <Shuffle className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Acak Baru</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onOpenStats}
            aria-label="Statistik"
            title="Statistik"
            className="rounded-lg p-2 text-stone-600 transition hover:bg-stone-200/60 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <BarChart3 className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onOpenHelp}
            aria-label="Cara Bermain"
            title="Cara Bermain"
            className="rounded-lg p-2 text-stone-600 transition hover:bg-stone-200/60 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <HelpCircle className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onToggleDark}
            aria-label="Ganti Tema"
            title="Ganti Tema"
            className="rounded-lg p-2 text-stone-600 transition hover:bg-stone-200/60 hover:text-stone-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </header>
  );
}
