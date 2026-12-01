import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { parseLKV1 } from '../src/engine/vectorStore';
import {
  CuratedPuzzle,
  EngineValidationError,
  GameEngine,
  calibrateScore,
  getOfflineDailyPuzzle,
} from '../src/engine/gameEngine';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = fs.existsSync(path.resolve(process.cwd(), 'data/vectors.lkv'))
  ? process.cwd()
  : fs.existsSync(path.resolve(process.cwd(), '../data/vectors.lkv'))
    ? path.resolve(process.cwd(), '..')
    : path.resolve(__dirname, '../..');

const vecBufNode = fs.readFileSync(path.join(repoRoot, 'data/vectors.lkv'));
const vecArrayBuffer = vecBufNode.buffer.slice(
  vecBufNode.byteOffset,
  vecBufNode.byteOffset + vecBufNode.byteLength
);
const puzzles: CuratedPuzzle[] = JSON.parse(
  fs.readFileSync(path.join(repoRoot, 'data/puzzles.json'), 'utf-8')
);

const store = parseLKV1(vecArrayBuffer);
const engine = new GameEngine(store, puzzles);

// 1. Metadata & vocabulary parity
assert.equal(store.count(), 53048, `Expected 53048 words, got ${store.count()}`);
assert.equal(store.dim, 300, `Expected dim 300, got ${store.dim}`);
assert.equal(puzzles.length, 105, `Expected 105 puzzles, got ${puzzles.length}`);

// 2. Calibrated similarity parity against Go measurements
const kopiTeh = calibrateScore(store.cosine('kopi', 'teh')!);
const kopiGelas = calibrateScore(store.cosine('kopi', 'gelas')!);
const kopiSepeda = calibrateScore(store.cosine('kopi', 'sepeda')!);

assert.ok(
  Math.abs(kopiTeh - 0.78785014) < 0.0001,
  `kopi/teh calibrated mismatch: ${kopiTeh}`
);
assert.ok(kopiGelas >= 0.4, `Expected kopi/gelas >= 0.40, got ${kopiGelas}`);
assert.ok(kopiSepeda < 0.4, `Expected kopi/sepeda < 0.40, got ${kopiSepeda}`);

// 3. Validation error parity
assert.throws(
  () => engine.validateWord('katatidakada', ['kopi', 'bintang']),
  (err: unknown) =>
    err instanceof EngineValidationError &&
    err.code === 'UNKNOWN_WORD' &&
    err.message === 'Kata tidak ditemukan dalam kamus Linkata.'
);
assert.throws(
  () => engine.validateWord('kopi', ['kopi', 'bintang']),
  (err: unknown) =>
    err instanceof EngineValidationError && err.code === 'DUPLICATE_WORD'
);
assert.throws(
  () => engine.validateWord('ab', []),
  (err: unknown) =>
    err instanceof EngineValidationError && err.code === 'INVALID_LENGTH'
);
assert.throws(
  () => engine.validateWord('dua kata', []),
  (err: unknown) =>
    err instanceof EngineValidationError && err.code === 'INVALID_CHARS'
);

// 4. Clue parity with Go engine on exact same 15 practice words
const clue = engine.computeClue(
  'kopi',
  'bintang',
  [
    'gelas',
    'cangkir',
    'kafe',
    'sore',
    'meja',
    'kursi',
    'kertas',
    'pena',
    'buku',
    'pintu',
    'jendela',
    'rumah',
    'jalan',
    'lampu',
    'pohon',
  ],
  'practice'
);
assert.equal(clue.word, 'langit', `Expected clue 'langit', got ${clue.word}`);
assert.equal(
  clue.connectsTo,
  'bintang',
  `Expected connectsTo 'bintang', got ${clue.connectsTo}`
);
assert.ok(
  Math.abs(clue.score - 0.4896114) < 0.0001,
  `Clue score mismatch: ${clue.score}`
);

// 5. Offline daily WIB determinism parity (2026-12-01 23:30 UTC -> 2026-12-02 WIB = #2)
const wibNextDay = getOfflineDailyPuzzle(
  puzzles,
  new Date('2026-12-01T23:30:00Z')
);
assert.equal(wibNextDay.date, '2026-12-02');
assert.equal(wibNextDay.number, 2);
assert.equal(wibNextDay.id, 2);

// 6. Real winning board detection
const winBoard = engine.evaluateBoard('kopi', 'teh', ['susu']);
assert.equal(winBoard.won, true);
assert.deepEqual(winBoard.shortestPath, ['kopi', 'teh']);
assert.ok(winBoard.avgPathStrength >= 0.78);

console.log(
  `TS Engine Parity PASS | vocab=${store.count()} | kopi/teh=${kopiTeh.toFixed(4)} | clue=${clue.word}->${clue.connectsTo} (${clue.score.toFixed(4)})`
);
