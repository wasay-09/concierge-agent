import { describe, expect, it } from 'vitest';
import { citedChunkIds, coerceSlots } from '../src/llm/anthropic.js';
import { MockProvider } from '../src/llm/mock.js';
import type { AnswerRequest } from '../src/llm/provider.js';
import { makeTenant } from './helpers.js';

const tenant = makeTenant();

function request(overrides: Partial<AnswerRequest> = {}): AnswerRequest {
  return {
    question: 'How much is teeth whitening?',
    tenant,
    intent: 'pricing',
    history: [],
    chunks: [
      {
        id: 'c1',
        heading: 'Pricing › Whitening',
        documentTitle: 'Pricing',
        text: 'In-clinic teeth whitening costs AED 2400 for a single session. Take-home trays cost AED 1600 and include two weeks of gel.',
        score: 4.2,
      },
      {
        id: 'c2',
        heading: 'Pricing › Implants',
        documentTitle: 'Pricing',
        text: 'A single dental implant costs AED 9500 including the crown.',
        score: 1.1,
      },
    ],
    ...overrides,
  };
}

describe('MockProvider', () => {
  it('answers only with sentences taken from the retrieved context', async () => {
    const provider = new MockProvider();
    const result = await provider.answer(request());

    expect(result.text).toContain('AED 2400');
    expect(result.provider).toBe('mock');
    // Every fact in the reply must exist verbatim in a supplied chunk.
    const corpus = request().chunks.map((c) => c.text).join(' ');
    for (const price of result.text.match(/AED [\d,]+/g) ?? []) {
      expect(corpus).toContain(price);
    }
  });

  it('is deterministic — the same question yields the same answer', async () => {
    const provider = new MockProvider();
    const first = await provider.answer(request());
    const second = await provider.answer(request());
    expect(first.text).toBe(second.text);
  });

  it('reports which chunks it drew on', async () => {
    const provider = new MockProvider();
    const result = await provider.answer(request());
    expect(result.usedChunkIds).toContain('c1');
  });

  it('prefers the sentence carrying an actual price for a pricing question', async () => {
    const provider = new MockProvider();
    const result = await provider.answer(request());
    const firstSentence = result.text.split('.')[0]!;
    expect(firstSentence).toMatch(/AED\s?2,?400/);
  });

  it('falls back to a handoff message when given no context', async () => {
    const provider = new MockProvider();
    const result = await provider.answer(request({ chunks: [] }));

    expect(result.text).toContain("I don't have that information");
    expect(result.text).toContain(tenant.escalation.target);
    expect(result.usedChunkIds).toEqual([]);
  });

  it('varies phrasing across different questions but not within one', async () => {
    const provider = new MockProvider();
    const a = await provider.answer(request({ question: 'What does whitening cost?' }));
    const b = await provider.answer(request({ question: 'Price for whitening please' }));
    expect(a.text).not.toBe(b.text);
  });

  it('extracts booking slots through the provider interface', async () => {
    const provider = new MockProvider();
    const slots = await provider.extractBooking({
      text: 'book teeth whitening tomorrow at 3pm',
      services: tenant.services,
      existing: {},
      now: new Date('2026-08-10T09:00:00Z'),
    });

    expect(slots).toMatchObject({
      service: 'Teeth whitening',
      preferredDate: '2026-08-11',
      preferredTime: '15:00',
    });
  });
});

describe('AnthropicProvider parsing helpers', () => {
  it('coerces a well-formed tool-use payload', () => {
    const slots = coerceSlots(
      {
        name: 'Aisha Rahman',
        phone: '+971 50 123 4567',
        service: 'teeth whitening',
        preferredDate: '2026-08-18',
        preferredTime: '15:00',
      },
      tenant.services,
    );

    expect(slots).toEqual({
      name: 'Aisha Rahman',
      phone: '+971501234567',
      service: 'Teeth whitening',
      preferredDate: '2026-08-18',
      preferredTime: '15:00',
    });
  });

  it('parses a JSON string payload as well as an object', () => {
    const slots = coerceSlots('{"name":"Omar","phone":null,"service":null}', tenant.services);
    expect(slots).toEqual({ name: 'Omar' });
  });

  it('drops nulls, the literal string "null" and empty values', () => {
    const slots = coerceSlots(
      { name: null, phone: '', service: 'null', preferredDate: 'unknown', preferredTime: null },
      tenant.services,
    );
    expect(slots).toEqual({});
  });

  it('rejects malformed dates, times and phone numbers rather than storing them', () => {
    const slots = coerceSlots(
      { preferredDate: 'next Tuesday', preferredTime: '3pm', phone: '123' },
      tenant.services,
    );
    expect(slots).toEqual({});
  });

  it('rejects a service that is not on the tenant list', () => {
    expect(coerceSlots({ service: 'Helicopter servicing' }, tenant.services)).toEqual({});
  });

  it('survives garbage input without throwing', () => {
    expect(coerceSlots('not json at all', tenant.services)).toEqual({});
    expect(coerceSlots(null, tenant.services)).toEqual({});
    expect(coerceSlots(42, tenant.services)).toEqual({});
  });

  it('maps bracketed citation markers back to chunk ids', () => {
    const req = request();
    expect(citedChunkIds('Whitening is AED 2400 [1].', req)).toEqual(['c1']);
    expect(citedChunkIds('Both [1][2] apply.', req).sort()).toEqual(['c1', 'c2']);
  });

  it('ignores out-of-range citation markers', () => {
    expect(citedChunkIds('See [9].', request())).toEqual(['c1', 'c2']);
  });

  it('attributes to every shown chunk when the model cites nothing', () => {
    expect(citedChunkIds('Whitening is AED 2400.', request())).toEqual(['c1', 'c2']);
  });
});
