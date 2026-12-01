import { FormEvent, useRef, useState } from 'react';
import { Lightbulb, Send } from 'lucide-react';
import { ClueResponse } from '../types/game';

interface WordInputProps {
  wordCount: number;
  maxWords: number;
  clueUnlockAt: number;
  clueUsed: boolean;
  clueLoading: boolean;
  lastClue: ClueResponse | null;
  submitting: boolean;
  disabled: boolean;
  error: string | null;
  onClearError: () => void;
  onSubmit: (word: string) => Promise<boolean>;
  onRequestClue: () => void;
}

export function WordInput({
  wordCount,
  maxWords,
  clueUnlockAt,
  clueUsed,
  clueLoading,
  lastClue,
  submitting,
  disabled,
  error,
  onClearError,
  onSubmit,
  onRequestClue,
}: WordInputProps) {
  const [value, setValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const clueUnlocked = wordCount >= clueUnlockAt && !clueUsed && !disabled;
  const remainingForClue = Math.max(0, clueUnlockAt - wordCount);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim() || submitting || disabled) return;
    const ok = await onSubmit(value);
    if (ok) {
      setValue('');
      inputRef.current?.focus();
    }
  };

  return (
    <div className="space-y-2">
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
        >
          {error}
        </div>
      )}

      {lastClue && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
          Petunjuk ditambahkan: <span className="font-bold">{lastClue.word}</span> (terhubung ke{' '}
          <span className="font-semibold">{lastClue.connectsTo}</span> ·{' '}
          {Math.round(lastClue.score * 100)}%)
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <div className="relative flex-1">
          <input
            ref={inputRef}
            type="text"
            value={value}
            disabled={disabled || submitting}
            onChange={(e) => {
              setValue(e.target.value);
              if (error) onClearError();
            }}
            placeholder={
              disabled ? 'Permainan selesai' : 'Ketik kata bahasa Indonesia (3–15 huruf)...'
            }
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="w-full rounded-xl border border-stone-300 bg-white px-4 py-2.5 pr-20 text-sm font-medium text-stone-900 shadow-xs outline-none transition placeholder:text-stone-400 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 disabled:cursor-not-allowed disabled:bg-stone-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-teal-400 dark:disabled:bg-zinc-800/60"
          />
          <span className="font-mono-num pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-stone-400 dark:text-zinc-500">
            {wordCount}/{maxWords}
          </span>
        </div>

        <button
          type="submit"
          disabled={disabled || submitting || !value.trim()}
          className="inline-flex h-[42px] items-center gap-1.5 rounded-xl bg-stone-900 px-4 text-sm font-semibold text-white shadow-xs transition hover:bg-stone-800 disabled:cursor-not-allowed disabled:opacity-45 dark:bg-teal-600 dark:hover:bg-teal-500"
        >
          <Send className="h-4 w-4" />
          <span className="hidden sm:inline">{submitting ? 'Memeriksa...' : 'Tambah'}</span>
        </button>

        <button
          type="button"
          onClick={onRequestClue}
          disabled={!clueUnlocked || clueLoading}
          title={
            clueUsed
              ? 'Petunjuk sudah digunakan pada papan ini'
              : remainingForClue > 0
                ? `Tambah ${remainingForClue} kata lagi untuk membuka petunjuk`
                : 'Dapatkan 1 kata jembatan otomatis'
          }
          className={`inline-flex h-[42px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
            clueUnlocked
              ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-900/50'
              : 'cursor-not-allowed border-stone-200 bg-stone-100 text-stone-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-500'
          }`}
        >
          <Lightbulb className="h-4 w-4" />
          <span className="hidden md:inline">
            {clueLoading
              ? 'Mencari...'
              : clueUsed
                ? 'Terpakai'
                : remainingForClue > 0
                  ? `Petunjuk (${remainingForClue})`
                  : 'Petunjuk'}
          </span>
        </button>
      </form>
    </div>
  );
}
