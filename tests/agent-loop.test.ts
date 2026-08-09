import { describe, expect, it } from 'vitest';
import { handleMessage, TenantNotFoundError, type AgentDeps } from '../src/agent/loop.js';
import { tenantAnalytics } from '../src/analytics.js';
import { MockProvider } from '../src/llm/mock.js';
import {
  getBookingForConversation,
  listEscalations,
  listEvents,
  topContentGaps,
} from '../src/store.js';
import { seedFixture } from './helpers.js';

const CLOCK = () => new Date('2026-08-10T08:00:00Z'); // Monday, 12:00 in Dubai

function makeDeps(): AgentDeps {
  const { db, retriever, config } = seedFixture();
  return { db, retriever, config, provider: new MockProvider(), now: CLOCK };
}

describe('agent loop — grounded answering', () => {
  it('answers a question from the tenant documents with citations', async () => {
    const deps = makeDeps();
    const response = await handleMessage(deps, {
      tenantId: 'acme',
      message: 'How much is teeth whitening?',
    });

    expect(response.grounded).toBe(true);
    expect(response.reply).toContain('AED 2400');
    expect(response.citations.length).toBeGreaterThan(0);
    expect(response.citations[0]!.documentTitle).toBe('Pricing');
    expect(response.escalated).toBe(false);
    expect(response.intent).toBe('pricing');
    expect(response.provider).toBe('mock');
  });

  it('never states a fact that is not in the retrieved context', async () => {
    const deps = makeDeps();
    const response = await handleMessage(deps, {
      tenantId: 'acme',
      message: 'What are your opening hours?',
    });

    expect(response.reply).toContain('09:00');
    // The rival tenant's prices must never appear in Acme's answer.
    expect(response.reply).not.toContain('350');
  });

  it('exposes the retrieval trace used to produce the answer', async () => {
    const deps = makeDeps();
    const response = await handleMessage(deps, {
      tenantId: 'acme',
      message: 'teeth whitening price',
    });

    expect(response.retrieval.queryTerms).toContain('whiten');
    expect(response.retrieval.matchedTerms).toContain('whiten');
    expect(response.retrieval.chunks.length).toBeGreaterThan(0);
    expect(response.retrieval.chunks[0]!.score).toBeGreaterThan(0);
  });
});

describe('agent loop — refusal gate', () => {
  it('refuses rather than guessing when nothing relevant is retrieved', async () => {
    const deps = makeDeps();
    const response = await handleMessage(deps, {
      tenantId: 'acme',
      message: 'Do you service helicopter turbines?',
    });

    expect(response.grounded).toBe(false);
    expect(response.reply).toContain("I don't have that information");
    expect(response.citations).toEqual([]);
  });

  it('records the refused question as a content gap', async () => {
    const deps = makeDeps();
    await handleMessage(deps, { tenantId: 'acme', message: 'Do you offer laser eye surgery?' });
    await handleMessage(deps, { tenantId: 'acme', message: 'laser eye surgery offered?' });

    const gaps = topContentGaps(deps.db, 'acme');
    expect(gaps.length).toBeGreaterThan(0);
    expect(gaps[0]!.count).toBe(2); // both phrasings normalise to one gap
  });

  it('escalates a refused question with the full transcript', async () => {
    const deps = makeDeps();
    const response = await handleMessage(deps, {
      tenantId: 'acme',
      message: 'Do you service helicopter turbines?',
    });

    expect(response.escalated).toBe(true);
    const escalations = listEscalations(deps.db, 'acme');
    expect(escalations).toHaveLength(1);
    expect(escalations[0]!.reason).toBe('low_confidence');
    expect(escalations[0]!.target).toBe('team@acme.test');
    expect(JSON.parse(escalations[0]!.transcript)).toHaveLength(1);
  });

  it('respects a raised confidence threshold', async () => {
    const { db, retriever, config } = seedFixture({ confidenceThreshold: 0.99 });
    const deps: AgentDeps = { db, retriever, config, provider: new MockProvider(), now: CLOCK };

    const response = await handleMessage(deps, {
      tenantId: 'acme',
      message: 'How much is teeth whitening?',
    });
    expect(response.grounded).toBe(false);
  });
});

describe('agent loop — escalation', () => {
  it('hands off immediately when a human is requested, without a RAG answer', async () => {
    const deps = makeDeps();
    const response = await handleMessage(deps, {
      tenantId: 'acme',
      message: 'I want to speak to a human',
    });

    expect(response.escalated).toBe(true);
    expect(response.escalationReason).toBe('user_requested_human');
    expect(response.reply).toContain('team@acme.test');
  });

  it('acknowledges a complaint and routes it with the sentiment score', async () => {
    const deps = makeDeps();
    const response = await handleMessage(deps, {
      tenantId: 'acme',
      message: 'This is terrible, nobody answered my calls and I am furious',
    });

    expect(response.escalated).toBe(true);
    expect(response.reply).toContain('sorry');
    const escalation = listEscalations(deps.db, 'acme')[0]!;
    expect(escalation.sentiment).toBeLessThan(0);
    expect(JSON.parse(escalation.details).reasons).toContain('negative_sentiment');
  });

  it('mentions opening hours when the handoff happens out of hours', async () => {
    const deps = makeDeps();
    const outOfHours: AgentDeps = { ...deps, now: () => new Date('2026-08-10T22:00:00Z') };
    const response = await handleMessage(outOfHours, {
      tenantId: 'acme',
      message: 'Please put me through to a person',
    });
    expect(response.reply).toContain('closed');
  });
});

describe('agent loop — booking', () => {
  it('fills slots across turns and confirms the booking', async () => {
    const deps = makeDeps();
    const turns = [
      'I would like to book teeth whitening',
      'next Tuesday',
      'afternoon',
      'My name is Aisha Rahman',
      '+971 50 123 4567',
    ];

    let conversationId: string | undefined;
    let last;
    for (const message of turns) {
      last = await handleMessage(deps, { tenantId: 'acme', message, ...(conversationId ? { conversationId } : {}) });
      conversationId = last.conversationId;
    }

    expect(last!.booking?.status).toBe('confirmed');
    expect(last!.booking).toMatchObject({
      service: 'Teeth whitening',
      preferredDate: '2026-08-18',
      preferredTime: '15:00',
      name: 'Aisha Rahman',
      phone: '+971501234567',
    });
    expect(last!.missingSlots).toEqual([]);
    expect(last!.reply).toContain('Aisha Rahman');
  });

  it('asks for one missing detail at a time', async () => {
    const deps = makeDeps();
    const first = await handleMessage(deps, {
      tenantId: 'acme',
      message: 'I want to book an appointment',
    });

    expect(first.missingSlots[0]).toBe('service');
    expect(first.reply).toContain('Teeth whitening');
    expect(first.escalated).toBe(false);

    const second = await handleMessage(deps, {
      tenantId: 'acme',
      conversationId: first.conversationId,
      message: 'teeth whitening',
    });
    expect(second.missingSlots[0]).toBe('preferredDate');
  });

  it('surfaces a validation message for an invalid phone number', async () => {
    const deps = makeDeps();
    const first = await handleMessage(deps, {
      tenantId: 'acme',
      message: 'Book teeth whitening for tomorrow morning, name is Omar Said',
    });
    const second = await handleMessage(deps, {
      tenantId: 'acme',
      conversationId: first.conversationId,
      message: 'my number is 12345',
    });

    expect(second.reply).toMatch(/double-check/i);
    expect(second.booking?.status).toBe('pending');
  });

  it('logs the booking webhook payload in demo mode instead of sending it', async () => {
    const deps = makeDeps();
    let conversationId: string | undefined;
    for (const message of [
      'book teeth whitening',
      'tomorrow',
      '3pm',
      'My name is Sara Khan',
      '0501112222',
    ]) {
      const response = await handleMessage(deps, {
        tenantId: 'acme',
        message,
        ...(conversationId ? { conversationId } : {}),
      });
      conversationId = response.conversationId;
    }

    const events = listEvents(deps.db, 'acme');
    expect(events).toHaveLength(1);
    expect(events[0]!.type).toBe('booking.created');
    expect(events[0]!.delivery).toContain('logged');
    expect(JSON.parse(events[0]!.payload).booking.name).toBe('Sara Khan');
  });
});

describe('agent loop — tenant isolation and errors', () => {
  it('rejects an unknown tenant', async () => {
    const deps = makeDeps();
    await expect(
      handleMessage(deps, { tenantId: 'nope', message: 'hello' }),
    ).rejects.toBeInstanceOf(TenantNotFoundError);
  });

  it('will not resume another tenant\'s conversation', async () => {
    const deps = makeDeps();
    const acme = await handleMessage(deps, { tenantId: 'acme', message: 'whitening price?' });

    const rival = await handleMessage(deps, {
      tenantId: 'rival',
      conversationId: acme.conversationId,
      message: 'and the oil change?',
    });

    // A fresh conversation is started rather than the other tenant's history
    // being read or extended.
    expect(rival.conversationId).not.toBe(acme.conversationId);
    expect(getBookingForConversation(deps.db, 'rival', acme.conversationId)).toBeUndefined();
  });

  it('answers each tenant only from its own knowledge base', async () => {
    const deps = makeDeps();
    const acme = await handleMessage(deps, { tenantId: 'acme', message: 'what does it cost?' });
    const rival = await handleMessage(deps, { tenantId: 'rival', message: 'what does it cost?' });

    if (acme.grounded) expect(acme.reply).not.toContain('oil change');
    if (rival.grounded) expect(rival.reply).not.toContain('whitening');
  });

  it('rejects an empty message', async () => {
    const deps = makeDeps();
    await expect(handleMessage(deps, { tenantId: 'acme', message: '   ' })).rejects.toThrow();
  });
});

describe('analytics', () => {
  it('computes deflection, escalation and grounding rates', async () => {
    const deps = makeDeps();
    await handleMessage(deps, { tenantId: 'acme', message: 'How much is teeth whitening?' });
    await handleMessage(deps, { tenantId: 'acme', message: 'What are your opening hours?' });
    await handleMessage(deps, { tenantId: 'acme', message: 'Do you fix helicopters?' });

    const analytics = tenantAnalytics(deps.db, 'acme');
    expect(analytics.conversations).toBe(3);
    expect(analytics.escalatedConversations).toBe(1);
    expect(analytics.deflectionRate).toBeCloseTo(2 / 3, 2);
    expect(analytics.escalationRate).toBeCloseTo(1 / 3, 2);
    expect(analytics.groundedAnswerRate).toBeCloseTo(2 / 3, 2);
    expect(analytics.contentGaps).toBe(1);
  });

  it('scopes analytics to a single tenant', async () => {
    const deps = makeDeps();
    await handleMessage(deps, { tenantId: 'acme', message: 'whitening price?' });
    expect(tenantAnalytics(deps.db, 'rival').conversations).toBe(0);
  });
});
