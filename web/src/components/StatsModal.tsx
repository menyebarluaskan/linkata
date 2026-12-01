import { X } from 'lucide-react';
import { PlayerStats } from '../hooks/useStats';

interface StatsModalProps {
  open: boolean;
  stats: PlayerStats;
  onClose: () => void;
}

export function StatsModal({ open, stats, onClose }: StatsModalProps) {
  if (!open) return null;

  const winRate = stats.played > 0 ? Math.round((stats.won / stats.played) * 100) : 0;
  const recentDaily = Object.values(stats.dailyHistory)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 7);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-stone-900 dark:text-zinc-100">
            Statistik Pemain
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 grid grid-cols-4 gap-2 text-center">
          <div className="rounded-xl bg-stone-50 p-3 dark:bg-zinc-800/70">
            <div className="font-mono-num text-xl font-bold text-stone-900 dark:text-zinc-100">
              {stats.played}
            </div>
            <div className="text-[11px] text-stone-500 dark:text-zinc-400">Main</div>
          </div>
          <div className="rounded-xl bg-stone-50 p-3 dark:bg-zinc-800/70">
            <div className="font-mono-num text-xl font-bold text-stone-900 dark:text-zinc-100">
              {winRate}%
            </div>
            <div className="text-[11px] text-stone-500 dark:text-zinc-400">Menang</div>
          </div>
          <div className="rounded-xl bg-stone-50 p-3 dark:bg-zinc-800/70">
            <div className="font-mono-num text-xl font-bold text-stone-900 dark:text-zinc-100">
              {stats.currentStreak}
            </div>
            <div className="text-[11px] text-stone-500 dark:text-zinc-400">Rentetan</div>
          </div>
          <div className="rounded-xl bg-stone-50 p-3 dark:bg-zinc-800/70">
            <div className="font-mono-num text-xl font-bold text-stone-900 dark:text-zinc-100">
              {stats.bestWordCount ?? '—'}
            </div>
            <div className="text-[11px] text-stone-500 dark:text-zinc-400">Rekor Kata</div>
          </div>
        </div>

        <div className="mt-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-stone-500 dark:text-zinc-400">
            Riwayat Harian Terakhir
          </h3>
          {recentDaily.length === 0 ? (
            <p className="mt-2 text-xs text-stone-500 dark:text-zinc-400">
              Belum ada permainan harian yang selesai.
            </p>
          ) : (
            <div className="mt-2 space-y-1.5">
              {recentDaily.map((item) => (
                <div
                  key={item.date}
                  className="flex items-center justify-between rounded-lg bg-stone-50 px-3 py-2 text-xs dark:bg-zinc-800/50"
                >
                  <span className="font-semibold text-stone-700 dark:text-zinc-200">
                    Harian #{item.number} ({item.date})
                  </span>
                  <span
                    className={`font-mono-num font-semibold ${
                      item.won
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {item.won ? `${item.wordCount} kata · ${item.pathHops} langkah` : 'Kalah'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
