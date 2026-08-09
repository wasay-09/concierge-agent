import { describe, expect, it } from 'vitest';
import { decideEscalation } from '../src/agent/escalation.js';
import { checkOpen } from '../src/agent/hours.js';
import { detectIntent } from '../src/agent/intent.js';
import { analyzeSentiment } from '../src/agent/sentiment.js';
import {
  extractBookingSlots,
  extractDate,
  extractName,
  extractService,
  extractTime,
  isBookingComplete,
  missingSlots,
  validatePhone,
} from '../src/agent/slots.js';
import { makeTenant } from './helpers.js';

describe('intent detection', () => {
  it('classifies a plain question', () => {
    expect(detectIntent('Where are you located?').intent).toBe('question');
    expect(detectIntent('Do you treat children?').intent).toBe('question');
  });

  it('classifies pricing questions', () => {
    expect(detectIntent('How much is teeth whitening?').intent).toBe('pricing');
    expect(detectIntent('What does an implant cost?').intent).toBe('pricing');
    expect(detectIntent('Can you send me a quote?').intent).toBe('pricing');
  });

  it('classifies booking requests', () => {
    expect(detectIntent('I want to book an appointment').intent).toBe('booking');
    expect(detectIntent('Can I schedule a demo for Tuesday?').intent).toBe('booking');
    expect(detectIntent('I would like to arrange a viewing').intent).toBe('booking');
  });

  it('classifies complaints', () => {
    expect(detectIntent('This is unacceptable, I want a refund').intent).toBe('complaint');
    expect(detectIntent('Your service was terrible').intent).toBe('complaint');
    expect(detectIntent('Nobody answered my calls').intent).toBe('complaint');
  });

  it('classifies explicit requests for a human', () => {
    expect(detectIntent('Can I speak to a human please?').intent).toBe('human_handoff');
    expect(detectIntent('I want to talk to a real person').intent).toBe('human_handoff');
    expect(detectIntent('Please transfer me').intent).toBe('human_handoff');
  });

  it('prefers a human handoff over any other signal in the same message', () => {
    const result = detectIntent('How much is whitening? Actually, put me through to a person.');
    expect(result.intent).toBe('human_handoff');
  });

  it('prefers booking over pricing when the customer wants to book', () => {
    expect(detectIntent('How much is whitening and can I book it?').intent).toBe('booking');
  });

  it('is deterministic across repeated calls', () => {
    const message = 'How much is a cleaning?';
    expect(detectIntent(message)).toEqual(detectIntent(message));
  });
});

describe('sentiment', () => {
  it('scores neutral text at zero', () => {
    expect(analyzeSentiment('What are your opening hours?').score).toBe(0);
  });

  it('scores angry text negatively', () => {
    expect(analyzeSentiment('This is absolutely terrible and unacceptable').score).toBeLessThan(-2);
  });

  it('scores appreciative text positively', () => {
    expect(analyzeSentiment('Thanks, that was really helpful').score).toBeGreaterThan(0);
  });

  it('handles negation', () => {
    expect(analyzeSentiment('this is not good').score).toBeLessThan(0);
  });

  it('treats sustained shouting as an intensifier', () => {
    const shouted = analyzeSentiment('THIS IS COMPLETELY UNACCEPTABLE');
    const spoken = analyzeSentiment('This is completely unacceptable');
    expect(shouted.score).toBeLessThan(spoken.score);
  });
});

describe('slot validation and extraction', () => {
  it('accepts international and local phone formats', () => {
    expect(validatePhone('+971 50 123 4567')).toMatchObject({ valid: true, normalized: '+971501234567' });
    expect(validatePhone('(415) 555-0100')).toMatchObject({ valid: true, normalized: '4155550100' });
    expect(validatePhone('0501234567')).toMatchObject({ valid: true });
  });

  it('rejects phone numbers that are too short or too long', () => {
    expect(validatePhone('12345').valid).toBe(false);
    expect(validatePhone('1234567890123456789').valid).toBe(false);
    expect(validatePhone('not a number').valid).toBe(false);
  });

  it('extracts a name from natural phrasings, case-insensitively', () => {
    expect(extractName('My name is Aisha Rahman')).toBe('Aisha Rahman');
    expect(extractName('my name is aisha rahman')).toBe('Aisha Rahman');
    expect(extractName('This is Omar')).toBe('Omar');
  });

  it('does not mistake a scheduling reply for a name', () => {
    expect(extractName('afternoon works', { allowBare: true })).toBeUndefined();
    expect(extractName('Next Tuesday please', { allowBare: true })).toBeUndefined();
    expect(extractName("I'm looking for prices")).toBeUndefined();
  });

  it('only reads a bare reply as a name when a name was requested', () => {
    expect(extractName('Aisha Rahman')).toBeUndefined();
    expect(extractName('Aisha Rahman', { allowBare: true })).toBe('Aisha Rahman');
  });

  it('matches a service from the tenant list', () => {
    const services = ['Teeth whitening', 'Dental implant', 'Consultation'];
    expect(extractService('I want teeth whitening please', services)).toBe('Teeth whitening');
    expect(extractService('interested in an implant', services)).toBe('Dental implant');
    expect(extractService('something else entirely', services)).toBeUndefined();
  });

  it('resolves relative dates against an injected clock', () => {
    const now = new Date('2026-08-10T09:00:00Z'); // a Monday
    expect(extractDate('tomorrow', now)).toBe('2026-08-11');
    expect(extractDate('today', now)).toBe('2026-08-10');
    expect(extractDate('next Tuesday', now)).toBe('2026-08-18');
    expect(extractDate('in 3 days', now)).toBe('2026-08-13');
    expect(extractDate('12 September', now)).toBe('2026-09-12');
    expect(extractDate('2026-12-01', now)).toBe('2026-12-01');
    expect(extractDate('sometime soon', now)).toBeUndefined();
  });

  it('parses times into 24-hour form', () => {
    expect(extractTime('3pm')).toBe('15:00');
    expect(extractTime('at 9:30 am')).toBe('09:30');
    expect(extractTime('14:45')).toBe('14:45');
    expect(extractTime('morning')).toBe('10:00');
    expect(extractTime('afternoon')).toBe('15:00');
    expect(extractTime('whenever')).toBeUndefined();
  });

  it('merges newly extracted slots over existing ones', () => {
    const now = new Date('2026-08-10T09:00:00Z');
    const { slots } = extractBookingSlots('tomorrow at 3pm', {
      services: ['Teeth whitening'],
      existing: { name: 'Aisha', service: 'Teeth whitening' },
      now,
    });

    expect(slots).toMatchObject({
      name: 'Aisha',
      service: 'Teeth whitening',
      preferredDate: '2026-08-11',
      preferredTime: '15:00',
    });
  });

  it('reports a validation issue for a malformed phone number', () => {
    const { issues, slots } = extractBookingSlots('call me on 12345', { services: [] });
    expect(slots.phone).toBeUndefined();
    expect(issues[0]).toMatchObject({ slot: 'phone' });
  });

  it('reports missing slots in the order the agent should ask for them', () => {
    expect(missingSlots({})).toEqual(['service', 'preferredDate', 'preferredTime', 'name', 'phone']);
    expect(missingSlots({ service: 'X', preferredDate: '2026-01-01' })).toEqual([
      'preferredTime',
      'name',
      'phone',
    ]);
    expect(
      isBookingComplete({
        service: 'X',
        preferredDate: '2026-01-01',
        preferredTime: '10:00',
        name: 'A',
        phone: '0501234567',
      }),
    ).toBe(true);
  });
});

describe('escalation policy', () => {
  const base = {
    intent: 'question' as const,
    grounded: true,
    confidence: 0.8,
    sentimentScore: 0,
    consecutiveFailures: 0,
    negativeSentimentThreshold: -2,
  };

  it('does not escalate a confidently answered question', () => {
    expect(decideEscalation(base).escalate).toBe(false);
  });

  it('escalates when the customer asks for a human', () => {
    const decision = decideEscalation({ ...base, intent: 'human_handoff' });
    expect(decision.escalate).toBe(true);
    expect(decision.reason).toBe('user_requested_human');
  });

  it('escalates a complaint', () => {
    expect(decideEscalation({ ...base, intent: 'complaint' }).reason).toBe('complaint');
  });

  it('escalates on strongly negative sentiment', () => {
    const decision = decideEscalation({ ...base, sentimentScore: -4 });
    expect(decision.escalate).toBe(true);
    expect(decision.reasons).toContain('negative_sentiment');
  });

  it('escalates on low confidence', () => {
    const decision = decideEscalation({ ...base, grounded: false, confidence: 0.1 });
    expect(decision.escalate).toBe(true);
    expect(decision.reason).toBe('low_confidence');
  });

  it('reports repeated failure once the agent has already missed', () => {
    const decision = decideEscalation({ ...base, grounded: false, consecutiveFailures: 2 });
    expect(decision.reason).toBe('repeated_failure');
  });

  it('does not escalate mid-booking just because retrieval was weak', () => {
    const decision = decideEscalation({ ...base, intent: 'booking', grounded: false });
    expect(decision.escalate).toBe(false);
  });

  it('puts an explicit human request ahead of every other trigger', () => {
    const decision = decideEscalation({
      ...base,
      intent: 'human_handoff',
      grounded: false,
      sentimentScore: -6,
    });
    expect(decision.reason).toBe('user_requested_human');
    expect(decision.reasons.length).toBeGreaterThan(1);
  });
});

describe('business hours', () => {
  const tenant = makeTenant();

  it('reports open during opening hours in the tenant timezone', () => {
    // 08:00 UTC = 12:00 in Asia/Dubai on a Monday.
    expect(checkOpen(tenant, new Date('2026-08-10T08:00:00Z')).open).toBe(true);
  });

  it('reports closed outside opening hours and names the next opening', () => {
    // 22:00 UTC Monday = 02:00 Tuesday in Dubai.
    const state = checkOpen(tenant, new Date('2026-08-10T22:00:00Z'));
    expect(state.open).toBe(false);
    expect(state.nextOpen).toContain('09:00');
  });

  it('reports closed on a day with no configured hours', () => {
    // Friday is absent from the fixture's hours.
    expect(checkOpen(tenant, new Date('2026-08-14T08:00:00Z')).open).toBe(false);
  });
});
