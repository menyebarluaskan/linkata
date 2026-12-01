import { useState } from 'react';
import { Check, Share2, Shuffle, Trophy, X } from 'lucide-react';
import { BoardState, PuzzleResponse } from '../types/game';
import { buildShareText } from '../utils/share';

interface WinModalProps {
  open: boolean;
  puzzle: PuzzleResponse;
  board: BoardState;
  onClose: () => void;
  onNewPractice: () => void;
  onSwitchToPractice: () => void;
}

export function WinModal({
  open,
  puzzle,
  board,
  onClose,
  onNewPractice,
  onSwitchToPractice,
}: WinModalProps) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const avgPct = Math.round(board.avgPathStrength * 100);
  const hops = Math.max(0, board.shortestPath.length - 1);

  const handleShare = async () => {
    const text = buildShareText(puzzle, board);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback copy via textarea
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-start justify-between">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-xl ${
                board.won
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                  : 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
              }`}
            >
              <Trophy className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-stone-900 dark:text-zinc-100">
                {board.won ? 'Rantai Terhubung!' : 'Batas Kata Tercapai'}
              </h2>
              <p className="text-xs text-stone-500 dark:text-zinc-400">
                {puzzle.mode === 'daily' && puzzle.number
                  ? `Linkata Harian #${puzzle.number}`
                  : 'Mode Latihan'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 grid grid-cols-3 gap-2.5 text-center">
          <div className="rounded-xl bg-stone-50 p-3 dark:bg-zinc-800/70">
            <div className="font-mono-num text-xl font-bold text-stone-900 dark:text-zinc-100">
              {board.playerWordCount}
            </div>
            <div className="text-[11px] font-medium text-stone-500 dark:text-zinc-400">
              Kata Dipakai
            </div>
          </div>
          <div className="rounded-xl bg-stone-50 p-3 dark:bg-zinc-800/70">
            <div className="font-mono-num text-xl font-bold text-stone-900 dark:text-zinc-100">
              {board.won ? hops : '—'}
            </div>
            <div className="text-[11px] font-medium text-stone-500 dark:text-zinc-400">
              Langkah Terpendek
            </div>
          </div>
          <div className="rounded-xl bg-stone-50 p-3 dark:bg-zinc-800/70">
            <div className="font-mono-num text-xl font-bold text-stone-900 dark:text-zinc-100">
              {board.won ? `${avgPct}%` : '—'}
            </div>
            <div className="text-[11px] font-medium text-stone-500 dark:text-zinc-400">
              Rata-rata Tautan
            </div>
          </div>
        </div>

        {board.won && board.shortestPath.length >= 2 && (
          <div className="mt-4 rounded-xl border border-stone-200/80 bg-stone-50/70 p-3.5 dark:border-zinc-800 dark:bg-zinc-800/40">
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-stone-500 dark:text-zinc-400">
              Rantai Pemenang
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
              {board.shortestPath.map((word, idx) => {
                const isStart = idx === 0;
                const isEnd = idx === board.shortestPath.length - 1;
                return (
                  <span key={`${word}-${idx}`} className="inline-flex items-center gap-1.5">
                    <span
                      className={`rounded-full px-2.5 py-0.5 capitalize ${
                        isStart
                          ? 'bg-teal-600 text-white'
                          : isEnd
                            ? 'bg-orange-600 text-white'
                            : 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950/70 dark:text-emerald-200'
                      }`}
                    >
                      {word}
                    </span>
                    {!isEnd && <span className="text-stone-400">→</span>}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {!board.won && (
          <p className="mt-4 text-xs leading-relaxed text-stone-600 dark:text-zinc-400">
            Papan telah mencapai batas maksimal {board.maxPlayerWords} kata sebelum{' '}
            <span className="font-semibold capitalize">{board.startWord}</span> dan{' '}
            <span className="font-semibold capitalize">{board.endWord}</span> terhubung.
          </p>
        )}

        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={handleShare}
            className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-stone-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-stone-800 dark:bg-teal-600 dark:hover:bg-teal-500"
          >
            {copied ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
            <span>{copied ? 'Disalin!' : 'Bagikan Hasil'}</span>
          </button>

          {puzzle.mode === 'practice' ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onNewPractice();
              }}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-800 transition hover:bg-stone-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
            >
              <Shuffle className="h-4 w-4" />
              <span>Main Lagi</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                onClose();
                onSwitchToPractice();
              }}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-800 transition hover:bg-stone-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
            >
              <Shuffle className="h-4 w-4" />
              <span>Mode Latihan</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
