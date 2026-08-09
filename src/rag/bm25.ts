/**
 * BM25 (Okapi) — implemented from the standard formulation.
 *
 *   score(q, d) = Σ_{t ∈ q}  IDF(t) · ( f(t,d) · (k1 + 1) )
 *                            ─────────────────────────────────────────
 *                            f(t,d) + k1 · (1 − b + b · |d| / avgdl)
 *
 *   IDF(t) = ln( 1 + (N − n(t) + 0.5) / (n(t) + 0.5) )
 *
 * `k1` controls term-frequency saturation (higher = more reward for repeats),
 * `b` controls length normalisation (0 = none, 1 = full).
 *
 * These are pure functions with no storage coupling so the maths can be
 * unit-tested directly and reused by the browser demo.
 */

export interface Bm25Params {
  k1: number;
  b: number;
}

export const DEFAULT_BM25: Bm25Params = { k1: 1.2, b: 0.75 };

/**
 * Probabilistic IDF with the +1 smoothing that keeps the value non-negative
 * even for terms appearing in more than half the corpus.
 */
export function idf(totalDocs: number, docFreq: number): number {
  if (totalDocs <= 0) return 0;
  const n = Math.min(Math.max(docFreq, 0), totalDocs);
  return Math.log(1 + (totalDocs - n + 0.5) / (n + 0.5));
}

/** BM25 contribution of a single term to a single document. */
export function termScore(
  tf: number,
  docLength: number,
  avgDocLength: number,
  termIdf: number,
  params: Bm25Params = DEFAULT_BM25,
): number {
  if (tf <= 0) return 0;
  const { k1, b } = params;
  const norm = avgDocLength > 0 ? docLength / avgDocLength : 1;
  const denominator = tf + k1 * (1 - b + b * norm);
  if (denominator === 0) return 0;
  return (termIdf * (tf * (k1 + 1))) / denominator;
}

/**
 * The maximum score a single term can ever contribute, reached as tf → ∞.
 * Used to normalise a raw BM25 score into a bounded confidence signal.
 */
export function maxTermScore(termIdf: number, params: Bm25Params = DEFAULT_BM25): number {
  return termIdf * (params.k1 + 1);
}

export interface InMemoryDoc {
  id: string;
  /** Term frequencies for this document. */
  tf: Map<string, number>;
  /** Document length in tokens. */
  length: number;
}

export interface InMemoryHit {
  id: string;
  score: number;
  termScores: Record<string, number>;
}

/**
 * A tiny in-memory BM25 index. The SQLite retriever uses the same formulas
 * against the `postings` table; this variant backs the static demo and makes
 * the maths easy to assert in tests.
 */
export class Bm25Index {
  private readonly docs = new Map<string, InMemoryDoc>();
  private readonly df = new Map<string, number>();
  private totalLength = 0;

  private readonly params: Bm25Params;

  constructor(params: Bm25Params = DEFAULT_BM25) {
    this.params = params;
  }

  add(id: string, terms: string[]): void {
    if (this.docs.has(id)) throw new Error(`duplicate document id: ${id}`);
    const tf = new Map<string, number>();
    for (const term of terms) tf.set(term, (tf.get(term) ?? 0) + 1);
    for (const term of tf.keys()) this.df.set(term, (this.df.get(term) ?? 0) + 1);
    this.docs.set(id, { id, tf, length: terms.length });
    this.totalLength += terms.length;
  }

  get size(): number {
    return this.docs.size;
  }

  get avgDocLength(): number {
    return this.docs.size === 0 ? 0 : this.totalLength / this.docs.size;
  }

  docFreq(term: string): number {
    return this.df.get(term) ?? 0;
  }

  idf(term: string): number {
    return idf(this.docs.size, this.docFreq(term));
  }

  search(queryTerms: string[], topK = 5): InMemoryHit[] {
    const unique = [...new Set(queryTerms)];
    const avg = this.avgDocLength;
    const hits: InMemoryHit[] = [];

    for (const doc of this.docs.values()) {
      let score = 0;
      const termScores: Record<string, number> = {};
      for (const term of unique) {
        const tf = doc.tf.get(term);
        if (!tf) continue;
        const contribution = termScore(tf, doc.length, avg, this.idf(term), this.params);
        if (contribution > 0) {
          termScores[term] = contribution;
          score += contribution;
        }
      }
      if (score > 0) hits.push({ id: doc.id, score, termScores });
    }

    hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    return hits.slice(0, topK);
  }
}
