import { describe, expect, it } from 'vitest';
import { chunkText, htmlToText } from '../src/rag/chunk.js';
import { stem, tokenize } from '../src/rag/tokenize.js';

describe('chunking', () => {
  it('attaches the full heading path to every chunk', () => {
    const chunks = chunkText(
      ['# Clinic', '', 'Intro paragraph about the clinic.', '', '## Pricing', '', 'Whitening costs AED 2400.'].join('\n'),
    );

    expect(chunks).toHaveLength(2);
    expect(chunks[0]!.heading).toBe('Clinic');
    expect(chunks[1]!.heading).toBe('Clinic › Pricing');
    expect(chunks[1]!.text).toContain('AED 2400');
  });

  it('starts a new chunk at each heading so sections never bleed together', () => {
    const chunks = chunkText(
      ['## A', '', 'Alpha content.', '', '## B', '', 'Bravo content.'].join('\n'),
    );
    expect(chunks.map((c) => c.heading)).toEqual(['A', 'B']);
    expect(chunks[0]!.text).not.toContain('Bravo');
  });

  it('packs paragraphs up to the token budget', () => {
    const paragraph = `${'word '.repeat(60).trim()}.`;
    const chunks = chunkText(
      ['# Doc', '', paragraph, '', paragraph, '', paragraph].join('\n'),
      { maxTokens: 130, overlapTokens: 0 },
    );

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.text.split(/\s+/).length).toBeLessThanOrEqual(130);
    }
  });

  it('overlaps consecutive chunks so facts spanning a boundary stay findable', () => {
    const first = Array.from({ length: 40 }, (_, i) => `alpha${i}`).join(' ');
    const second = Array.from({ length: 40 }, (_, i) => `beta${i}`).join(' ');
    const chunks = chunkText(['# Doc', '', first, '', second].join('\n'), {
      maxTokens: 45,
      overlapTokens: 10,
    });

    expect(chunks.length).toBeGreaterThan(1);
    const tailOfFirst = chunks[0]!.text.split(/\s+/).slice(-10);
    const headOfSecond = chunks[1]!.text.split(/\s+/).slice(0, 10);
    expect(headOfSecond).toEqual(tailOfFirst);
  });

  it('splits a single oversized paragraph rather than emitting a giant chunk', () => {
    const huge = Array.from({ length: 300 }, (_, i) => `w${i}`).join(' ');
    const chunks = chunkText(huge, { maxTokens: 50, overlapTokens: 5 });

    expect(chunks.length).toBeGreaterThanOrEqual(6);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(50);
    }
  });

  it('assigns strictly increasing ordinals', () => {
    const chunks = chunkText(['# A', '', 'one.', '', '## B', '', 'two.', '', '## C', '', 'three.'].join('\n'));
    expect(chunks.map((c) => c.ordinal)).toEqual([0, 1, 2]);
  });

  it('returns no chunks for empty or whitespace-only input', () => {
    expect(chunkText('')).toEqual([]);
    expect(chunkText('   \n\n  ')).toEqual([]);
  });

  it('converts HTML to headed text before chunking', () => {
    const text = htmlToText(
      '<div><h2>Pricing</h2><p>Whitening is <b>AED 2400</b>.</p><ul><li>Trays AED 1600</li></ul></div>',
    );
    expect(text).toContain('## Pricing');
    expect(text).toContain('AED 2400');
    expect(text).toContain('Trays AED 1600');
    expect(text).not.toContain('<');

    const chunks = chunkText(
      '<div><h2>Pricing</h2><p>Whitening is AED 2400.</p></div>',
    );
    expect(chunks[0]!.heading).toBe('Pricing');
  });

  it('strips script and style content out of HTML', () => {
    const text = htmlToText('<p>Keep</p><script>alert(1)</script><style>.x{}</style>');
    expect(text).toContain('Keep');
    expect(text).not.toContain('alert');
    expect(text).not.toContain('.x{}');
  });
});

describe('tokenisation', () => {
  it('lowercases, strips punctuation and removes stopwords', () => {
    expect(tokenize('What are the Opening Hours?')).toEqual(['open', 'hour']);
  });

  it('applies conservative stemming so plurals match singulars', () => {
    expect(stem('prices')).toBe('price');
    expect(stem('policies')).toBe('policy');
    expect(stem('booking')).toBe('book');
    expect(stem('business')).toBe('business');
  });

  it('keeps numbers and currency-adjacent tokens', () => {
    expect(tokenize('AED 2400 per session')).toContain('2400');
    expect(tokenize('AED 2400 per session')).toContain('aed');
  });

  it('produces the same terms for equivalent phrasings', () => {
    const a = new Set(tokenize('How much does whitening cost?'));
    const b = new Set(tokenize('whitening costs'));
    expect([...b].every((term) => a.has(term))).toBe(true);
  });
});
