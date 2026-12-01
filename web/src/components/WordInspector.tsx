import { Link2, X } from 'lucide-react';
import { BoardEdge, BoardNode } from '../types/game';

interface WordInspectorProps {
  selectedWord: string | null;
  nodes: BoardNode[];
  edges: BoardEdge[];
  onSelectWord: (word: string | null) => void;
}

const CLUSTER_LABEL: Record<BoardNode['cluster'], { text: string; badgeClass: string }> = {
  both: {
    text: 'Rantai Terhubung',
    badgeClass:
      'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
  },
  start: {
    text: 'Kelompok Kata Awal',
    badgeClass: 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300',
  },
  end: {
    text: 'Kelompok Kata Tujuan',
    badgeClass:
      'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300',
  },
  none: {
    text: 'Belum Terhubung',
    badgeClass: 'bg-stone-100 text-stone-600 dark:bg-zinc-800 dark:text-zinc-400',
  },
};

export function WordInspector({
  selectedWord,
  nodes,
  edges,
  onSelectWord,
}: WordInspectorProps) {
  if (!selectedWord) {
    return (
      <div className="rounded-xl border border-stone-200/80 bg-white/80 p-3.5 text-xs text-stone-500 shadow-xs dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-400">
        Klik salah satu kata di papan untuk melihat skor kedekatan maknanya.
      </div>
    );
  }

  const node = nodes.find((n) => n.word === selectedWord);
  if (!node) return null;

  const connections = edges
    .filter((e) => e.source === selectedWord || e.target === selectedWord)
    .map((e) => ({
      other: e.source === selectedWord ? e.target : e.source,
      score: e.score,
      onPath: e.onPath,
    }))
    .sort((a, b) => b.score - a.score);

  const badge = CLUSTER_LABEL[node.cluster];

  return (
    <div className="rounded-xl border border-stone-200 bg-white p-3.5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-base font-bold capitalize text-stone-900 dark:text-zinc-100">
              {node.word}
            </span>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${badge.badgeClass}`}>
              {badge.text}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-stone-500 dark:text-zinc-400">
            {connections.length === 0
              ? 'Belum memiliki tautan ≥ 40% dengan kata lain di papan.'
              : `${connections.length} tautan aktif (maks. 5 tautan terkuat disimpan)`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onSelectWord(null)}
          aria-label="Tutup inspektur kata"
          className="rounded-md p-1 text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {connections.length > 0 && (
        <div className="mt-3 space-y-2">
          {connections.map((conn) => {
            const pct = Math.round(conn.score * 100);
            return (
              <button
                key={conn.other}
                type="button"
                onClick={() => onSelectWord(conn.other)}
                className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1 text-left transition hover:bg-stone-50 dark:hover:bg-zinc-800/70"
              >
                <Link2 className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                <span className="w-28 truncate text-xs font-semibold capitalize text-stone-800 dark:text-zinc-200">
                  {conn.other}
                </span>
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-stone-100 dark:bg-zinc-800">
                  <div
                    className={`h-full rounded-full ${
                      conn.onPath
                        ? 'bg-emerald-500'
                        : pct >= 70
                          ? 'bg-teal-500'
                          : 'bg-amber-500'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(8, pct))}%` }}
                  />
                </div>
                <span className="font-mono-num w-10 text-right text-xs font-semibold text-stone-700 dark:text-zinc-300">
                  {pct}%
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
