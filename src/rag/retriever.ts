import type { DB } from '../db/index.js';
import type { ChunkRecord, RetrievalResult, ScoredChunk } from '../types.js';
import { DEFAULT_BM25, idf, maxTermScore, termScore, type Bm25Params } from './bm25.js';
import { computeConfidence } from './confidence.js';
import { cosineSimilarity, HashingEmbedder, type EmbeddingModel } from './embeddings.js';
import { tokenize, uniqueTerms } from './tokenize.js';

export interface Retriever {
  readonly name: string;
  retrieve(tenantId: string, query: string, topK: number): RetrievalResult;
}

interface PostingRow {
  chunk_id: string;
  tf: number;
  length: number;
}

interface ChunkRow {
  id: string;
  tenant_id: string;
  document_id: string;
  ordinal: number;
  heading: string;
  text: string;
  length: number;
  embedding: string | null;
  document_title: string;
}

function toChunkRecord(row: ChunkRow): ChunkRecord {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    documentId: row.document_id,
    ordinal: row.ordinal,
    heading: row.heading,
    text: row.text,
    length: row.length,
  };
}

const EMPTY = (queryTerms: string[]): RetrievalResult => ({
  results: [],
  queryTerms,
  matchedTerms: [],
  coverage: 0,
  maxPossibleScore: 0,
  topScore: 0,
  confidence: 0,
});

/**
 * BM25 over the SQLite inverted index.
 *
 * EVERY statement is parameterised by `tenant_id`. There is no code path that
 * reads chunks or postings without it — this is what makes tenant isolation a
 * property of the retriever rather than of its callers.
 */
export class Bm25Retriever implements Retriever {
  readonly name = 'bm25';

  private readonly db: DB;
  private readonly params: Bm25Params;

  constructor(db: DB, params: Bm25Params = DEFAULT_BM25) {
    this.db = db;
    this.params = params;
  }

  private corpusStats(tenantId: string): { total: number; avgLength: number } {
    const row = this.db
      .prepare<[string], { total: number; avg_length: number | null }>(
        'SELECT COUNT(*) AS total, AVG(length) AS avg_length FROM chunks WHERE tenant_id = ?',
      )
      .get(tenantId);
    return { total: row?.total ?? 0, avgLength: row?.avg_length ?? 0 };
  }

  private docFreq(tenantId: string, term: string): number {
    const row = this.db
      .prepare<[string, string], { df: number }>(
        'SELECT COUNT(*) AS df FROM postings WHERE tenant_id = ? AND term = ?',
      )
      .get(tenantId, term);
    return row?.df ?? 0;
  }

  private postings(tenantId: string, term: string): PostingRow[] {
    return this.db
      .prepare<[string, string], PostingRow>(
        `SELECT p.chunk_id AS chunk_id, p.tf AS tf, c.length AS length
           FROM postings p
           JOIN chunks c ON c.id = p.chunk_id AND c.tenant_id = p.tenant_id
          WHERE p.tenant_id = ? AND p.term = ?`,
      )
      .all(tenantId, term);
  }

  private hydrate(tenantId: string, ids: string[]): Map<string, ChunkRow> {
    if (ids.length === 0) return new Map();
    const placeholders = ids.map(() => '?').join(',');
    const rows = this.db
      .prepare<string[], ChunkRow>(
        `SELECT c.*, d.title AS document_title
           FROM chunks c
           JOIN documents d ON d.id = c.document_id AND d.tenant_id = c.tenant_id
          WHERE c.tenant_id = ? AND c.id IN (${placeholders})`,
      )
      .all(tenantId, ...ids);
    return new Map(rows.map((row) => [row.id, row]));
  }

  retrieve(tenantId: string, query: string, topK: number): RetrievalResult {
    const queryTerms = uniqueTerms(tokenize(query));
    if (queryTerms.length === 0) return EMPTY(queryTerms);

    const { total, avgLength } = this.corpusStats(tenantId);
    if (total === 0) return EMPTY(queryTerms);

    const accumulator = new Map<string, { score: number; termScores: Record<string, number> }>();
    const matchedTerms: string[] = [];
    let maxPossibleScore = 0;

    for (const term of queryTerms) {
      const df = this.docFreq(tenantId, term);
      const termIdf = idf(total, df);
      // A term absent from the corpus contributes nothing and does not raise
      // the ceiling — otherwise unknown words would deflate every score.
      if (df === 0 || termIdf <= 0) continue;
      maxPossibleScore += maxTermScore(termIdf, this.params);
      matchedTerms.push(term);

      for (const posting of this.postings(tenantId, term)) {
        const contribution = termScore(
          posting.tf,
          posting.length,
          avgLength,
          termIdf,
          this.params,
        );
        if (contribution <= 0) continue;
        const entry = accumulator.get(posting.chunk_id) ?? { score: 0, termScores: {} };
        entry.score += contribution;
        entry.termScores[term] = contribution;
        accumulator.set(posting.chunk_id, entry);
      }
    }

    if (accumulator.size === 0) {
      return { ...EMPTY(queryTerms), maxPossibleScore };
    }

    const ranked = [...accumulator.entries()]
      .sort((a, b) => b[1].score - a[1].score || a[0].localeCompare(b[0]))
      .slice(0, Math.max(1, topK));

    const chunkRows = this.hydrate(tenantId, ranked.map(([id]) => id));

    const results: ScoredChunk[] = [];
    for (const [id, entry] of ranked) {
      const row = chunkRows.get(id);
      if (!row) continue;
      results.push({
        chunk: toChunkRecord(row),
        score: entry.score,
        termScores: entry.termScores,
        documentTitle: row.document_title,
      });
    }

    const coverage = queryTerms.length === 0 ? 0 : matchedTerms.length / queryTerms.length;
    const topScore = results[0]?.score ?? 0;
    const confidence = computeConfidence({
      topScore,
      maxPossibleScore,
      coverage,
      resultCount: results.length,
    });

    return { results, queryTerms, matchedTerms, coverage, maxPossibleScore, topScore, confidence };
  }
}

/**
 * Optional dense path behind the same interface.
 *
 * BM25 stays authoritative for scoring and confidence (it is explainable and
 * key-free); the embedding model is used to *re-rank* and to surface chunks
 * that share meaning but not vocabulary, fused via reciprocal rank fusion.
 */
export class HybridRetriever implements Retriever {
  readonly name = 'hybrid';
  private static readonly RRF_K = 60;

  private readonly db: DB;
  private readonly lexical: Bm25Retriever;
  private readonly embedder: EmbeddingModel;

  constructor(db: DB, lexical: Bm25Retriever, embedder: EmbeddingModel = new HashingEmbedder()) {
    this.db = db;
    this.lexical = lexical;
    this.embedder = embedder;
  }

  private embedQuery(query: string): number[] {
    const sync = this.embedder.embedSync;
    if (sync) return sync.call(this.embedder, query);
    // Async-only models cannot be used on this synchronous path; callers
    // should pre-embed. Fall back to lexical-only behaviour.
    return [];
  }

  retrieve(tenantId: string, query: string, topK: number): RetrievalResult {
    // Retrieve a wider lexical candidate set so fusion has something to work
    // with, then trim after re-ranking.
    const lexicalResult = this.lexical.retrieve(tenantId, query, Math.max(topK * 3, 12));
    const queryVector = this.embedQuery(query);
    if (queryVector.length === 0) {
      return { ...lexicalResult, results: lexicalResult.results.slice(0, topK) };
    }

    const rows = this.db
      .prepare<[string], ChunkRow>(
        `SELECT c.*, d.title AS document_title
           FROM chunks c
           JOIN documents d ON d.id = c.document_id AND d.tenant_id = c.tenant_id
          WHERE c.tenant_id = ? AND c.embedding IS NOT NULL`,
      )
      .all(tenantId);

    const dense = rows
      .map((row) => ({
        row,
        similarity: cosineSimilarity(queryVector, JSON.parse(row.embedding!) as number[]),
      }))
      .filter((entry) => entry.similarity > 0.15)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, Math.max(topK * 3, 12));

    const fused = new Map<string, { rrf: number; scored?: ScoredChunk; row?: ChunkRow }>();

    lexicalResult.results.forEach((scored, index) => {
      const entry = fused.get(scored.chunk.id) ?? { rrf: 0 };
      entry.rrf += 1 / (HybridRetriever.RRF_K + index + 1);
      entry.scored = scored;
      fused.set(scored.chunk.id, entry);
    });

    dense.forEach((entry, index) => {
      const existing = fused.get(entry.row.id) ?? { rrf: 0 };
      existing.rrf += 1 / (HybridRetriever.RRF_K + index + 1);
      existing.row = entry.row;
      fused.set(entry.row.id, existing);
    });

    const results: ScoredChunk[] = [...fused.entries()]
      .sort((a, b) => b[1].rrf - a[1].rrf || a[0].localeCompare(b[0]))
      .slice(0, topK)
      .map(([, entry]) => {
        if (entry.scored) return entry.scored;
        const row = entry.row!;
        return {
          chunk: toChunkRecord(row),
          // Dense-only hits carry no BM25 mass; they are surfaced as context
          // but never inflate the grounding confidence.
          score: 0,
          termScores: {},
          documentTitle: row.document_title,
        } satisfies ScoredChunk;
      })
      .filter((r) => Boolean(r.chunk.id));

    return {
      ...lexicalResult,
      results,
      topScore: lexicalResult.topScore,
    };
  }
}
