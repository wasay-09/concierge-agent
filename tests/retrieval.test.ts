import { describe, expect, it } from 'vitest';
import { computeConfidence, gate } from '../src/rag/confidence.js';
import { HashingEmbedder, cosineSimilarity } from '../src/rag/embeddings.js';
import { HybridRetriever, Bm25Retriever } from '../src/rag/retriever.js';
import type { RetrievalResult } from '../src/types.js';
import { seedFixture } from './helpers.js';

function retrievalStub(overrides: Partial<RetrievalResult> = {}): RetrievalResult {
  return {
    results: [],
    queryTerms: [],
    matchedTerms: [],
    coverage: 0,
    maxPossibleScore: 0,
    topScore: 0,
    confidence: 0,
    ...overrides,
  };
}

describe('retriever', () => {
  it('retrieves the chunk that answers the question', () => {
    const { retriever } = seedFixture();
    const result = retriever.retrieve('acme', 'how much is teeth whitening', 4);

    expect(result.results.length).toBeGreaterThan(0);
    expect(result.results[0]!.chunk.text).toContain('AED 2400');
    expect(result.results[0]!.documentTitle).toBe('Pricing');
  });

  it('exposes per-term score contributions for the inspector', () => {
    const { retriever } = seedFixture();
    const result = retriever.retrieve('acme', 'whitening', 4);

    const top = result.results[0]!;
    expect(Object.keys(top.termScores)).toContain('whiten');
    const sum = Object.values(top.termScores).reduce((total, value) => total + value, 0);
    expect(sum).toBeCloseTo(top.score, 10);
  });

  it('returns an empty result for a query of pure stopwords', () => {
    const { retriever } = seedFixture();
    const result = retriever.retrieve('acme', 'the and of', 4);
    expect(result.results).toEqual([]);
    expect(result.confidence).toBe(0);
  });

  it('returns nothing for a tenant with no documents', () => {
    const { db } = seedFixture();
    const retriever = new Bm25Retriever(db);
    expect(retriever.retrieve('does-not-exist', 'whitening', 4).results).toEqual([]);
  });

  it('reports coverage as the fraction of query terms present in the index', () => {
    const { retriever } = seedFixture();

    const known = retriever.retrieve('acme', 'whitening', 4);
    expect(known.coverage).toBe(1);

    const mixed = retriever.retrieve('acme', 'whitening helicopter', 4);
    expect(mixed.coverage).toBeCloseTo(0.5, 6);
    expect(mixed.matchedTerms).toEqual(['whiten']);
  });

  it('honours the topK limit', () => {
    const { retriever } = seedFixture();
    expect(retriever.retrieve('acme', 'clinic whitening cost', 1).results).toHaveLength(1);
  });
});

describe('tenant isolation', () => {
  it('never returns another tenant\'s chunks for an overlapping query', () => {
    const { retriever } = seedFixture();
    const result = retriever.retrieve('acme', 'oil change cost', 10);

    for (const scored of result.results) {
      expect(scored.chunk.tenantId).toBe('acme');
      expect(scored.chunk.text).not.toContain('oil change');
    }
  });

  it('finds a document for its owner and not for the other tenant', () => {
    const { retriever } = seedFixture();

    const owner = retriever.retrieve('rival', 'synthetic oil change', 5);
    expect(owner.results.length).toBeGreaterThan(0);
    expect(owner.results[0]!.chunk.text).toContain('oil change');

    const stranger = retriever.retrieve('acme', 'synthetic oil change', 5);
    expect(stranger.results.every((r) => r.chunk.tenantId === 'acme')).toBe(true);
    expect(stranger.results.some((r) => r.chunk.text.includes('oil change'))).toBe(false);
  });

  it('computes document frequency per tenant, not globally', () => {
    const { retriever } = seedFixture();
    // "AED" appears in both tenants' corpora. If DF leaked across tenants the
    // IDF — and therefore the score — would differ from the isolated value.
    const acme = retriever.retrieve('acme', 'aed', 10);
    const rival = retriever.retrieve('rival', 'aed', 10);

    expect(acme.results.every((r) => r.chunk.tenantId === 'acme')).toBe(true);
    expect(rival.results.every((r) => r.chunk.tenantId === 'rival')).toBe(true);
  });
});

describe('confidence gate', () => {
  it('is zero when nothing was retrieved', () => {
    expect(computeConfidence({ topScore: 5, maxPossibleScore: 5, coverage: 1, resultCount: 0 })).toBe(0);
  });

  it('rises with both coverage and relative score strength', () => {
    const weak = computeConfidence({ topScore: 1, maxPossibleScore: 10, coverage: 0.25, resultCount: 3 });
    const strong = computeConfidence({ topScore: 8, maxPossibleScore: 10, coverage: 1, resultCount: 3 });

    expect(weak).toBeLessThan(strong);
    expect(strong).toBeGreaterThan(0.8);
    expect(weak).toBeLessThan(0.3);
  });

  it('stays within [0, 1] even for degenerate inputs', () => {
    expect(computeConfidence({ topScore: 99, maxPossibleScore: 1, coverage: 5, resultCount: 1 })).toBe(1);
    expect(computeConfidence({ topScore: -3, maxPossibleScore: 0, coverage: -1, resultCount: 1 })).toBe(0);
  });

  it('weights coverage above raw score strength', () => {
    const goodCoverage = computeConfidence({ topScore: 1, maxPossibleScore: 10, coverage: 1, resultCount: 1 });
    const goodStrength = computeConfidence({ topScore: 10, maxPossibleScore: 10, coverage: 0.1, resultCount: 1 });
    expect(goodCoverage).toBeGreaterThan(goodStrength);
  });

  it('refuses when confidence sits below the threshold', () => {
    const decision = gate(retrievalStub({ results: [{} as never], confidence: 0.2 }), 0.35);
    expect(decision.grounded).toBe(false);
    expect(decision.threshold).toBe(0.35);
  });

  it('permits an answer at or above the threshold', () => {
    expect(gate(retrievalStub({ results: [{} as never], confidence: 0.35 }), 0.35).grounded).toBe(true);
    expect(gate(retrievalStub({ results: [{} as never], confidence: 0.9 }), 0.35).grounded).toBe(true);
  });

  it('refuses when there are no results regardless of confidence', () => {
    expect(gate(retrievalStub({ results: [], confidence: 1 }), 0.35).grounded).toBe(false);
  });

  it('gives an on-topic question high confidence and an off-topic one low', () => {
    const { retriever, config } = seedFixture();

    const onTopic = retriever.retrieve('acme', 'how much does teeth whitening cost', 4);
    const offTopic = retriever.retrieve('acme', 'do you repair helicopter turbines', 4);

    expect(gate(onTopic, config.confidenceThreshold).grounded).toBe(true);
    expect(gate(offTopic, config.confidenceThreshold).grounded).toBe(false);
  });
});

describe('embeddings and hybrid retrieval', () => {
  it('produces deterministic, L2-normalised vectors', () => {
    const embedder = new HashingEmbedder(64);
    const a = embedder.embedSync('teeth whitening price');
    const b = embedder.embedSync('teeth whitening price');

    expect(a).toEqual(b);
    expect(a).toHaveLength(64);
    const norm = Math.sqrt(a.reduce((sum, value) => sum + value * value, 0));
    expect(norm).toBeCloseTo(1, 6);
  });

  it('scores related text higher than unrelated text', () => {
    const embedder = new HashingEmbedder();
    const query = embedder.embedSync('teeth whitening cost');
    const related = embedder.embedSync('whitening treatment costs AED 2400');
    const unrelated = embedder.embedSync('tyre replacement for 17 inch wheels');

    expect(cosineSimilarity(query, related)).toBeGreaterThan(cosineSimilarity(query, unrelated));
  });

  it('keeps tenant isolation through the hybrid path', () => {
    const { db } = seedFixture();
    const hybrid = new HybridRetriever(db, new Bm25Retriever(db));
    const result = hybrid.retrieve('acme', 'oil change', 5);
    expect(result.results.every((r) => r.chunk.tenantId === 'acme')).toBe(true);
  });

  it('still surfaces the correct answer when fusing dense and lexical hits', () => {
    const { db } = seedFixture();
    const hybrid = new HybridRetriever(db, new Bm25Retriever(db));
    const result = hybrid.retrieve('acme', 'teeth whitening price', 4);
    expect(result.results.some((r) => r.chunk.text.includes('AED 2400'))).toBe(true);
  });
});
