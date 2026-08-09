import { describe, expect, it } from 'vitest';
import { Bm25Index, DEFAULT_BM25, idf, maxTermScore, termScore } from '../src/rag/bm25.js';

describe('BM25 mathematics', () => {
  it('computes IDF using the standard probabilistic formula', () => {
    // ln(1 + (N - n + 0.5) / (n + 0.5)) with N=10, n=1 → ln(1 + 9.5/1.5)
    expect(idf(10, 1)).toBeCloseTo(Math.log(1 + 9.5 / 1.5), 12);
    expect(idf(100, 50)).toBeCloseTo(Math.log(1 + 50.5 / 50.5), 12);
  });

  it('keeps IDF non-negative even for a term present in every document', () => {
    // Without the +1 smoothing this classic case would go negative.
    expect(idf(10, 10)).toBeGreaterThan(0);
    expect(idf(10, 10)).toBeCloseTo(Math.log(1 + 0.5 / 10.5), 12);
  });

  it('returns zero IDF for an empty corpus', () => {
    expect(idf(0, 0)).toBe(0);
  });

  it('computes the term score exactly as the Okapi formula specifies', () => {
    const termIdf = 2;
    const tf = 3;
    const docLength = 100;
    const avgLength = 80;
    const { k1, b } = DEFAULT_BM25;

    const expected =
      (termIdf * (tf * (k1 + 1))) / (tf + k1 * (1 - b + b * (docLength / avgLength)));

    expect(termScore(tf, docLength, avgLength, termIdf)).toBeCloseTo(expected, 12);
  });

  it('saturates term frequency: doubling tf gives less than double the score', () => {
    const single = termScore(1, 50, 50, 1);
    const double = termScore(2, 50, 50, 1);
    const tenfold = termScore(10, 50, 50, 1);

    expect(double).toBeGreaterThan(single);
    expect(double).toBeLessThan(single * 2);
    expect(tenfold).toBeLessThan(maxTermScore(1));
  });

  it('approaches the k1+1 ceiling as term frequency grows', () => {
    const ceiling = maxTermScore(1);
    expect(ceiling).toBeCloseTo(DEFAULT_BM25.k1 + 1, 12);
    expect(termScore(100_000, 50, 50, 1)).toBeGreaterThan(ceiling * 0.99);
    expect(termScore(100_000, 50, 50, 1)).toBeLessThan(ceiling);
  });

  it('penalises long documents through length normalisation', () => {
    const shortDoc = termScore(2, 20, 100, 1);
    const averageDoc = termScore(2, 100, 100, 1);
    const longDoc = termScore(2, 500, 100, 1);

    expect(shortDoc).toBeGreaterThan(averageDoc);
    expect(averageDoc).toBeGreaterThan(longDoc);
  });

  it('disables length normalisation when b = 0', () => {
    const params = { k1: 1.2, b: 0 };
    expect(termScore(2, 10, 100, 1, params)).toBeCloseTo(termScore(2, 1000, 100, 1, params), 12);
  });

  it('scores zero for a term that does not occur', () => {
    expect(termScore(0, 100, 100, 5)).toBe(0);
  });

  it('ranks the document containing the rarer query term higher', () => {
    const index = new Bm25Index();
    index.add('common', ['clinic', 'clinic', 'open', 'hours']);
    index.add('rare', ['clinic', 'whitening', 'price']);
    index.add('other', ['clinic', 'implant', 'crown']);

    const hits = index.search(['whitening']);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.id).toBe('rare');
  });

  it('exposes per-term contributions that sum to the total score', () => {
    const index = new Bm25Index();
    index.add('a', ['teeth', 'whitening', 'price']);
    index.add('b', ['implant', 'price']);

    const [hit] = index.search(['teeth', 'whitening']);
    const sum = Object.values(hit!.termScores).reduce((total, value) => total + value, 0);
    expect(sum).toBeCloseTo(hit!.score, 12);
    expect(Object.keys(hit!.termScores).sort()).toEqual(['teeth', 'whitening']);
  });

  it('tracks corpus statistics used by the formula', () => {
    const index = new Bm25Index();
    index.add('a', ['one', 'two']);
    index.add('b', ['one', 'two', 'three', 'four']);

    expect(index.size).toBe(2);
    expect(index.avgDocLength).toBe(3);
    expect(index.docFreq('one')).toBe(2);
    expect(index.docFreq('three')).toBe(1);
    expect(index.docFreq('absent')).toBe(0);
  });

  it('rejects duplicate document ids rather than silently double-counting', () => {
    const index = new Bm25Index();
    index.add('a', ['x']);
    expect(() => index.add('a', ['y'])).toThrow(/duplicate/);
  });
});
