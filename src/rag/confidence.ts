import type { RetrievalResult } from '../types.js';

/**
 * Grounding confidence.
 *
 * Two independent signals are combined:
 *
 *  1. `coverage` — how much of the user's question the index can even speak
 *     to (matched query terms / total query terms). Catches "you asked about
 *     something I have no documents for".
 *  2. `strength` — the top chunk's BM25 score as a fraction of the
 *     theoretical maximum for this query. Catches "I matched a word, but
 *     only weakly, in a long unrelated chunk".
 *
 * Coverage is weighted higher because a confidently-scored match on one
 * incidental word is the classic hallucination trigger.
 */
export const COVERAGE_WEIGHT = 0.6;
export const STRENGTH_WEIGHT = 0.4;

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function computeConfidence(input: {
  topScore: number;
  maxPossibleScore: number;
  coverage: number;
  resultCount: number;
}): number {
  if (input.resultCount === 0) return 0;
  const strength = input.maxPossibleScore > 0
    ? clamp01(input.topScore / input.maxPossibleScore)
    : 0;
  return clamp01(COVERAGE_WEIGHT * clamp01(input.coverage) + STRENGTH_WEIGHT * strength);
}

export interface GateDecision {
  grounded: boolean;
  confidence: number;
  threshold: number;
}

/**
 * The refusal gate. When this returns `grounded: false` the agent MUST NOT
 * attempt an answer — it says it does not have the information and offers a
 * human. This is the single control that keeps the bot from inventing
 * clinic prices.
 */
export function gate(retrieval: RetrievalResult, threshold: number): GateDecision {
  const grounded = retrieval.results.length > 0 && retrieval.confidence >= threshold;
  return { grounded, confidence: retrieval.confidence, threshold };
}
