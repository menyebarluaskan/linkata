export interface BridgeClue {
  word: string;
  bestAnchor: string;
  anchorSim: number;
}

export class VectorStore {
  readonly words: string[];
  readonly index: Map<string, number>;
  readonly invNorm: Float32Array;
  readonly data: Int8Array;
  readonly dim: number;
  readonly sourceId: number;

  constructor(
    words: string[],
    index: Map<string, number>,
    invNorm: Float32Array,
    data: Int8Array,
    dim: number,
    sourceId: number
  ) {
    this.words = words;
    this.index = index;
    this.invNorm = invNorm;
    this.data = data;
    this.dim = dim;
    this.sourceId = sourceId;
  }

  has(word: string): boolean {
    return this.index.has(word);
  }

  count(): number {
    return this.words.length;
  }

  lookupId(word: string): number | undefined {
    return this.index.get(word);
  }

  cosine(a: string, b: string): number | null {
    const ia = this.index.get(a);
    if (ia === undefined) return null;
    const ib = this.index.get(b);
    if (ib === undefined) return null;
    if (ia === ib) return 1.0;
    return this.cosineById(ia, ib);
  }

  cosineById(i: number, j: number): number {
    if (i === j) return 1.0;
    const ni = this.invNorm[i];
    const nj = this.invNorm[j];
    if (ni === 0 || nj === 0) return 0;

    const d = this.dim;
    const offA = i * d;
    const offB = j * d;
    const data = this.data;

    let dot = 0;
    for (let k = 0; k < d; k++) {
      dot += data[offA + k] * data[offB + k];
    }
    return dot * ni * nj;
  }

  countNeighborsAbove(word: string, minCosine: number): number {
    const id = this.index.get(word);
    if (id === undefined) return 0;
    const n = this.words.length;
    let count = 0;
    for (let j = 0; j < n; j++) {
      if (j === id) continue;
      if (this.cosineById(id, j) >= minCosine) {
        count++;
      }
    }
    return count;
  }

  findBridgeClue(
    startWords: string[],
    endWords: string[],
    excludeWords: string[],
    minSim: number
  ): BridgeClue | null {
    const startIDs: number[] = [];
    for (const w of startWords) {
      const id = this.index.get(w);
      if (id !== undefined) startIDs.push(id);
    }
    const endIDs: number[] = [];
    for (const w of endWords) {
      const id = this.index.get(w);
      if (id !== undefined) endIDs.push(id);
    }
    if (startIDs.length === 0 || endIDs.length === 0 || this.words.length === 0) {
      return null;
    }

    const exclude = new Set<number>();
    for (const w of excludeWords) {
      const id = this.index.get(w);
      if (id !== undefined) exclude.add(id);
    }

    // Find closest pair (a in startIDs, b in endIDs)
    let bestA = startIDs[0];
    let bestB = endIDs[0];
    let bestPairSim = -2.0;
    for (const a of startIDs) {
      for (const b of endIDs) {
        const sim = this.cosineById(a, b);
        if (sim > bestPairSim) {
          bestPairSim = sim;
          bestA = a;
          bestB = b;
        }
      }
    }

    const d = this.dim;
    const offA = bestA * d;
    const offB = bestB * d;
    const na = this.invNorm[bestA];
    const nb = this.invNorm[bestB];
    const data = this.data;

    const mid = new Float32Array(d);
    let midNormSq = 0;
    for (let k = 0; k < d; k++) {
      const v = data[offA + k] * na + data[offB + k] * nb;
      mid[k] = v;
      midNormSq += v * v;
    }
    if (midNormSq === 0) return null;

    const midInvNorm = 1.0 / Math.sqrt(midNormSq);
    for (let k = 0; k < d; k++) {
      mid[k] *= midInvNorm;
    }

    let bestWordId = 0;
    let bestScore = -2.0;
    let bestMidAnchorSim = -2.0;
    let bestAnchorId = bestA;
    let found = false;

    const n = this.words.length;
    const wordA = this.words[bestA];
    const wordB = this.words[bestB];

    for (let idx = 0; idx < n; idx++) {
      if (exclude.has(idx)) continue;
      const cand = this.words[idx];
      if (
        cand.includes(wordA) ||
        wordA.includes(cand) ||
        cand.includes(wordB) ||
        wordB.includes(cand)
      ) {
        continue;
      }

      const ni = this.invNorm[idx];
      if (ni === 0) continue;

      const offC = idx * d;
      let dotMid = 0;
      for (let k = 0; k < d; k++) {
        dotMid += data[offC + k] * mid[k];
      }
      const midSim = dotMid * ni;

      if (found && midSim < bestScore - 0.25) {
        continue;
      }

      const simA = this.cosineById(idx, bestA);
      const simB = this.cosineById(idx, bestB);

      let maxAnchorSim = simA;
      let anchorId = bestA;
      if (simB > maxAnchorSim) {
        maxAnchorSim = simB;
        anchorId = bestB;
      }

      const minSide = simA < simB ? simA : simB;
      let score = midSim * 0.65 + minSide * 0.35;
      if (maxAnchorSim >= minSim) {
        score += 0.2;
      }

      if (!found || score > bestScore) {
        found = true;
        bestScore = score;
        bestWordId = idx;
        bestAnchorId = anchorId;
        bestMidAnchorSim = maxAnchorSim;
      }
    }

    if (!found) return null;

    let finalAnchorId = bestAnchorId;
    let finalAnchorSim = bestMidAnchorSim;
    for (const a of startIDs) {
      const sim = this.cosineById(bestWordId, a);
      if (sim > finalAnchorSim) {
        finalAnchorSim = sim;
        finalAnchorId = a;
      }
    }
    for (const b of endIDs) {
      const sim = this.cosineById(bestWordId, b);
      if (sim > finalAnchorSim) {
        finalAnchorSim = sim;
        finalAnchorId = b;
      }
    }

    return {
      word: this.words[bestWordId],
      bestAnchor: this.words[finalAnchorId],
      anchorSim: finalAnchorSim,
    };
  }
}

export function parseLKV1(buffer: ArrayBuffer): VectorStore {
  if (buffer.byteLength < 16) {
    throw new Error('LKV1 buffer too small');
  }

  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder('utf-8');

  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'LKV1') {
    throw new Error(`Invalid LKV1 magic: ${magic}`);
  }

  const version = view.getUint16(4, true);
  if (version !== 1) {
    throw new Error(`Unsupported LKV1 version: ${version}`);
  }

  const dim = view.getUint16(6, true);
  if (dim === 0) {
    throw new Error('Invalid LKV1 dim 0');
  }

  const wordCount = view.getUint32(8, true);
  const sourceId = view.getUint32(12, true);

  let offset = 16;
  const words: string[] = new Array(wordCount);
  const index = new Map<string, number>();

  for (let i = 0; i < wordCount; i++) {
    const len = bytes[offset++];
    if (len === 0 || offset + len > buffer.byteLength) {
      throw new Error(`Corrupt word entry at index ${i}`);
    }
    const word = decoder.decode(bytes.subarray(offset, offset + len));
    offset += len;
    words[i] = word;
    index.set(word, i);
  }

  const invNormByteLen = wordCount * 4;
  if (offset + invNormByteLen > buffer.byteLength) {
    throw new Error('Unexpected EOF reading invNorm table');
  }

  // Use DataView per float32 because offset after variable-length strings is not guaranteed 4-byte aligned.
  const invNorm = new Float32Array(wordCount);
  for (let i = 0; i < wordCount; i++) {
    invNorm[i] = view.getFloat32(offset + i * 4, true);
  }
  offset += invNormByteLen;

  const matrixLen = wordCount * dim;
  if (offset + matrixLen > buffer.byteLength) {
    throw new Error('Unexpected EOF reading vector matrix');
  }

  // Zero-copy Int8Array view directly over the remaining ArrayBuffer.
  const data = new Int8Array(buffer, offset, matrixLen);

  return new VectorStore(words, index, invNorm, data, dim, sourceId);
}
