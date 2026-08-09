import type { EscalationReason, Intent } from '../types.js';

export interface EscalationInput {
  intent: Intent;
  grounded: boolean;
  confidence: number;
  sentimentScore: number;
  /** Consecutive prior turns the agent could not answer. */
  consecutiveFailures: number;
  negativeSentimentThreshold: number;
}

export interface EscalationDecision {
  escalate: boolean;
  reason?: EscalationReason;
  /** All triggers that fired, most important first. */
  reasons: EscalationReason[];
}

/**
 * Escalation policy.
 *
 * Order matters: an explicit request for a human always wins, because
 * overriding it with "let me try to help first" is the single most
 * infuriating thing a support bot does.
 */
export function decideEscalation(input: EscalationInput): EscalationDecision {
  const reasons: EscalationReason[] = [];

  if (input.intent === 'human_handoff') reasons.push('user_requested_human');
  if (input.intent === 'complaint') reasons.push('complaint');
  if (input.sentimentScore <= input.negativeSentimentThreshold) {
    reasons.push('negative_sentiment');
  }
  // A second consecutive miss means the knowledge base genuinely lacks this;
  // keep trying once, then hand over with the full transcript.
  if (!input.grounded && input.consecutiveFailures >= 1) reasons.push('repeated_failure');
  else if (!input.grounded && input.intent !== 'booking') reasons.push('low_confidence');

  const deduped = [...new Set(reasons)];
  const decision: EscalationDecision = { escalate: deduped.length > 0, reasons: deduped };
  if (deduped[0]) decision.reason = deduped[0];
  return decision;
}
