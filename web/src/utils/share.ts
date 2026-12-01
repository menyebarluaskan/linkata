import { BoardState, PuzzleResponse } from '../types/game';

export function buildShareText(puzzle: PuzzleResponse, board: BoardState): string {
  const header =
    puzzle.mode === 'daily' && puzzle.number
      ? `Linkata Harian #${puzzle.number}`
      : 'Linkata Latihan';

  const status = board.won ? 'Terhubung!' : 'Belum terhubung';
  const pct = Math.round(board.avgPathStrength * 100);

  const path = board.shortestPath;
  const pathVisual =
    path.length >= 2
      ? path
          .map((w, idx) => {
            if (idx === 0) return `🟢 ${w}`;
            if (idx === path.length - 1) return `🟠 ${w}`;
            return `⚪`;
          })
          .join(' — ')
      : `🟢 ${board.startWord} ✕ 🟠 ${board.endWord}`;

  const lines = [
    `${header} — ${status}`,
    pathVisual,
    board.won
      ? `${board.playerWordCount} kata · Rantai ${path.length - 1} langkah · Rata-rata ${pct}%`
      : `${board.playerWordCount}/${board.maxPlayerWords} kata digunakan`,
    'Mainkan di linkata',
  ];

  return lines.join('\n');
}
