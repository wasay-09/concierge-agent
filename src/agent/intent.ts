import type { Intent } from '../types.js';

interface Rule {
  intent: Intent;
  pattern: RegExp;
  weight: number;
}

/**
 * Deterministic intent classifier.
 *
 * Rule-based on purpose: intent drives escalation and slot-filling, so it must
 * behave identically with and without an LLM, be unit-testable, and never cost
 * a round-trip. The LLM is reserved for composing prose.
 */
const RULES: Rule[] = [
  // --- human handoff -------------------------------------------------------
  { intent: 'human_handoff', pattern: /\b(speak|talk|chat)\s+(to|with)\s+(a\s+)?(human|person|someone|agent|representative|rep|advisor|manager|staff)\b/i, weight: 6 },
  { intent: 'human_handoff', pattern: /\b(real|actual|live)\s+(human|person|agent)\b/i, weight: 6 },
  { intent: 'human_handoff', pattern: /\b(human|agent|operator)\b\s*(please)?\s*$/i, weight: 4 },
  { intent: 'human_handoff', pattern: /\b(transfer|escalate|put me through|connect me)\b/i, weight: 5 },
  { intent: 'human_handoff', pattern: /\b(call me back|have someone call)\b/i, weight: 4 },

  // --- complaint -----------------------------------------------------------
  { intent: 'complaint', pattern: /\b(complaint|complain|complaining)\b/i, weight: 6 },
  { intent: 'complaint', pattern: /\b(terrible|awful|horrible|appalling|unacceptable|disgraceful|disgusting)\b/i, weight: 5 },
  { intent: 'complaint', pattern: /\b(angry|furious|frustrated|upset|disappointed|fed up)\b/i, weight: 4 },
  { intent: 'complaint', pattern: /\b(worst|rude|ignored|useless|scam|ripped off|rip off)\b/i, weight: 4 },
  { intent: 'complaint', pattern: /\b(refund|money back|compensation)\b/i, weight: 3 },
  { intent: 'complaint', pattern: /\b(no one|nobody)\s+(answered|replied|called|got back)\b/i, weight: 4 },

  // --- booking -------------------------------------------------------------
  { intent: 'booking', pattern: /\b(book|booking|reserve|reservation)\b/i, weight: 5 },
  { intent: 'booking', pattern: /\b(appointment|appt)\b/i, weight: 5 },
  { intent: 'booking', pattern: /\b(schedule|arrange|set up)\s+(a|an|my)?\s*(call|demo|viewing|visit|meeting|appointment|consultation)\b/i, weight: 5 },
  { intent: 'booking', pattern: /\b(viewing|walkthrough|site visit|test drive)\b/i, weight: 4 },
  { intent: 'booking', pattern: /\b(demo|trial)\s*(call|session)?\b/i, weight: 3 },
  { intent: 'booking', pattern: /\b(can|could|may)\s+i\s+(come|visit|see|get)\s+in\b/i, weight: 4 },
  { intent: 'booking', pattern: /\b(available|availability|free)\s+(slot|time|tomorrow|today|on|this|next)\b/i, weight: 3 },

  // --- pricing -------------------------------------------------------------
  { intent: 'pricing', pattern: /\bhow much\b/i, weight: 5 },
  { intent: 'pricing', pattern: /\b(price|pricing|prices|cost|costs|fee|fees|rate|rates|charge|charges)\b/i, weight: 4 },
  { intent: 'pricing', pattern: /\b(quote|quotation|estimate)\b/i, weight: 4 },
  { intent: 'pricing', pattern: /\b(expensive|cheap|affordable|budget)\b/i, weight: 2 },
  { intent: 'pricing', pattern: /(aed|usd|\$|£|€)\s?\d/i, weight: 2 },
  { intent: 'pricing', pattern: /\bper (month|year|seat|user|night|session)\b/i, weight: 2 },
];

/** Tie-break order when two intents score equally. */
const PRIORITY: Intent[] = ['human_handoff', 'complaint', 'booking', 'pricing', 'question'];

export interface IntentResult {
  intent: Intent;
  scores: Record<Intent, number>;
  matched: string[];
}

export function detectIntent(text: string): IntentResult {
  const scores: Record<Intent, number> = {
    question: 0.5, // baseline — anything unmatched is a question
    booking: 0,
    complaint: 0,
    pricing: 0,
    human_handoff: 0,
  };
  const matched: string[] = [];

  for (const rule of RULES) {
    if (rule.pattern.test(text)) {
      scores[rule.intent] += rule.weight;
      matched.push(`${rule.intent}:${rule.pattern.source.slice(0, 32)}`);
    }
  }

  let best: Intent = 'question';
  let bestScore = -Infinity;
  for (const intent of PRIORITY) {
    const score = scores[intent];
    if (score > bestScore) {
      best = intent;
      bestScore = score;
    }
  }

  return { intent: best, scores, matched };
}
