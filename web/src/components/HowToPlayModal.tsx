import { X } from 'lucide-react';

interface HowToPlayModalProps {
  open: boolean;
  onClose: () => void;
}

export function HowToPlayModal({ open, onClose }: HowToPlayModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-2xl border border-stone-200 bg-white p-6 shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-stone-900 dark:text-zinc-100">
            Cara Bermain Linkata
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

        <div className="mt-4 space-y-3.5 text-sm leading-relaxed text-stone-700 dark:text-zinc-300">
          <p>
            Hubungkan <strong>dua kata sasaran</strong> di papan dengan menyusun rantai kata yang
            memiliki kedekatan makna dalam bahasa Indonesia.
          </p>

          <ul className="space-y-2 text-xs sm:text-sm">
            <li className="flex gap-2.5">
              <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-teal-600" />
              <span>
                Ketik kata baku bahasa Indonesia (3–15 huruf, tanpa spasi atau tanda hubung).
              </span>
            </li>
            <li className="flex gap-2.5">
              <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-orange-500" />
              <span>
                Jika makna kata barumu cukup dekat (skor kedekatan <strong>≥ 40%</strong>) dengan
                kata yang sudah ada, garis tautan akan otomatis terbentuk.
              </span>
            </li>
            <li className="flex gap-2.5">
              <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
              <span>
                Setiap kata hanya menyimpan maksimal <strong>5 tautan terkuat</strong>. Klik kata
                mana pun untuk melihat skor persentasenya.
              </span>
            </li>
            <li className="flex gap-2.5">
              <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-amber-500" />
              <span>
                Usahakan menghubungkan kedua sisi dengan <strong>kata sesedikit mungkin</strong>{' '}
                (maksimal 50 kata per papan). Tombol <strong>Petunjuk</strong> terbuka setelah 25
                kata di mode Harian (15 kata di Latihan).
              </span>
            </li>
          </ul>

          <div className="rounded-xl bg-stone-50 p-3 text-xs text-stone-600 dark:bg-zinc-800/70 dark:text-zinc-400">
            <strong>Contoh:</strong> Untuk menghubungkan{' '}
            <span className="font-semibold text-teal-700 dark:text-teal-300">kopi</span> ke{' '}
            <span className="font-semibold text-orange-700 dark:text-orange-300">bintang</span>,
            kamu bisa mencoba: <em>kopi → kafe → malam → langit → bintang</em>.
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full rounded-xl bg-stone-900 py-2.5 text-sm font-semibold text-white transition hover:bg-stone-800 dark:bg-teal-600 dark:hover:bg-teal-500"
        >
          Mulai Bermain
        </button>
      </div>
    </div>
  );
}
