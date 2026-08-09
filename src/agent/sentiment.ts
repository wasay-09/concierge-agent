/**
 * Tiny lexicon sentiment scorer.
 *
 * Deliberately simple and explainable: it exists to decide "is this person
 * upset enough that a human should take over", not to do nuanced analysis.
 * Negation flips the polarity of the following word.
 */

const NEGATIVE: Record<string, number> = {
  angry: 2, furious: 3, upset: 2, annoyed: 2, frustrated: 2, frustrating: 2,
  disappointed: 2, disappointing: 2, terrible: 3, awful: 3, horrible: 3,
  appalling: 3, unacceptable: 3, disgusting: 3, disgraceful: 3, worst: 3,
  rude: 2, useless: 2, hopeless: 2, ridiculous: 2, disgrace: 3, scam: 3,
  broken: 1, late: 1, wrong: 1, failed: 2, failing: 2, fail: 2, ignored: 2,
  ignoring: 2, waiting: 1, delayed: 1, complaint: 2, complain: 2, refund: 1,
  cancel: 1, cancelling: 1, hate: 3, never: 1, unhappy: 2, poor: 2, bad: 2,
  overcharged: 3, misled: 3, lied: 3, rubbish: 2, nonsense: 2, pathetic: 3,
};

const POSITIVE: Record<string, number> = {
  thanks: 2, thank: 2, great: 2, excellent: 3, perfect: 3, lovely: 2,
  wonderful: 3, amazing: 3, helpful: 2, appreciate: 2, good: 1, nice: 1,
  brilliant: 3, fantastic: 3, happy: 2, pleased: 2, love: 2, awesome: 3,
};

const NEGATIONS = new Set(['not', 'no', "isn't", "wasn't", "didn't", "don't", 'never', 'without']);

export interface SentimentResult {
  /** Negative numbers mean negative sentiment. */
  score: number;
  hits: { word: string; value: number }[];
}

export function analyzeSentiment(text: string): SentimentResult {
  const words = text.toLowerCase().replace(/[^a-z' ]+/g, ' ').split(/\s+/).filter(Boolean);
  let score = 0;
  const hits: { word: string; value: number }[] = [];
  let negate = false;

  for (const word of words) {
    if (NEGATIONS.has(word)) {
      negate = true;
      // "never" is itself mildly negative in a support context.
      if (word === 'never') {
        score -= 1;
        hits.push({ word, value: -1 });
      }
      continue;
    }

    let value = 0;
    if (NEGATIVE[word] !== undefined) value = -NEGATIVE[word]!;
    else if (POSITIVE[word] !== undefined) value = POSITIVE[word]!;

    if (value !== 0) {
      if (negate) value = -value;
      score += value;
      hits.push({ word, value });
    }

    // Exclamation-heavy caps ("THIS IS UNACCEPTABLE!!") already scored above;
    // negation only carries to the next scored word.
    if (value !== 0) negate = false;
  }

  // All-caps shouting is an intensity signal when already negative.
  const letters = text.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 8 && letters === letters.toUpperCase() && score < 0) {
    score -= 1;
  }

  return { score, hits };
}
