import { tokenize } from './tokenize.js';

/**
 * Embedding abstraction. The default implementation is a local, dependency-free
 * hashing embedder so the optional dense-retrieval path works with ZERO API
 * keys. To use a hosted model instead, implement this interface and pass it to
 * `HybridRetriever` — nothing else in the system changes.
 */
export interface EmbeddingModel {
  readonly name: string;
  readonly dimensions: number;
  embed(text: string): Promise<number[]>;
  embedSync?(text: string): number[];
}

function fnv1a(input: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Hashed bag-of-terms with signed random projection.
 *
 * Each term is hashed to a bucket and a sign, plus its character trigrams are
 * hashed at lower weight so morphological variants land near each other. The
 * result is L2-normalised, so cosine similarity is a plain dot product.
 */
export class HashingEmbedder implements EmbeddingModel {
  readonly name = 'hashing-local-v1';

  readonly dimensions: number;

  constructor(dimensions = 256) {
    this.dimensions = dimensions;
  }

  embedSync(text: string): number[] {
    const vector = new Array<number>(this.dimensions).fill(0);
    const terms = tokenize(text);
    if (terms.length === 0) return vector;

    const counts = new Map<string, number>();
    for (const term of terms) counts.set(term, (counts.get(term) ?? 0) + 1);

    for (const [term, count] of counts) {
      // Sub-linear term weighting mirrors BM25's saturation behaviour.
      const weight = 1 + Math.log(count);
      const h = fnv1a(term);
      const bucket = h % this.dimensions;
      const sign = (h >>> 31) & 1 ? -1 : 1;
      vector[bucket]! += sign * weight;

      const padded = `^${term}$`;
      for (let i = 0; i + 3 <= padded.length; i++) {
        const gram = padded.slice(i, i + 3);
        const gh = fnv1a(gram, 0x9dc5811c);
        const gb = gh % this.dimensions;
        const gs = (gh >>> 31) & 1 ? -1 : 1;
        vector[gb]! += gs * weight * 0.25;
      }
    }

    let norm = 0;
    for (const value of vector) norm += value * value;
    norm = Math.sqrt(norm);
    if (norm > 0) {
      for (let i = 0; i < vector.length; i++) vector[i]! /= norm;
    }
    return vector;
  }

  async embed(text: string): Promise<number[]> {
    return this.embedSync(text);
  }
}

/** Cosine similarity for L2-normalised vectors (falls back to full cosine). */
export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
