import { extractBookingSlots } from '../agent/slots.js';
import { tokenize, uniqueTerms } from '../rag/tokenize.js';
import type { BookingSlots } from '../types.js';
import type {
  AnswerRequest,
  AnswerResult,
  ExtractBookingRequest,
  LLMProvider,
} from './provider.js';

interface Candidate {
  text: string;
  chunkId: string;
  chunkRank: number;
  position: number;
  score: number;
  /** Terms from the parent section heading — often where the topic word lives. */
  headingTerms: Set<string>;
}

/** Stable, tiny string hash — used to vary phrasing without randomness. */
function hash(value: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function pick<T>(options: readonly T[], seed: number): T {
  return options[seed % options.length]!;
}

function splitSentences(text: string): string[] {
  return text
    // Bullets survive chunking as inline " - item"; treat them as sentences.
    .split(/(?<=[.!?])\s+(?=[A-Z(])|\s+(?=[-•]\s)/)
    .map((s) => s.replace(/^[-•]\s*/, '').trim())
    .filter((s) => s.length > 0);
}

const OPENERS = {
  warm: [
    'Happy to help —',
    'Of course —',
    'Good question —',
    'Sure thing —',
  ],
  friendly: ['Sure —', 'Yep —', 'Happy to help —', 'Absolutely —'],
  professional: ['Certainly.', 'Here is what we have:', 'To confirm:', ''],
  concise: ['', '', '', ''],
} as const;

const CLOSERS = {
  warm: [
    'Would you like me to get that booked in for you?',
    'Anything else I can check for you?',
    'Just say the word if you would like to arrange a time.',
  ],
  friendly: [
    'Want me to set something up?',
    'Anything else you want to know?',
    'Let me know if you would like to book a slot.',
  ],
  professional: [
    'Let me know if you would like to proceed.',
    'I can arrange an appointment if that would help.',
    'Happy to provide further detail on request.',
  ],
  concise: ['', '', ''],
} as const;

/**
 * Deterministic, offline answering.
 *
 * Composes a reply by extractive summarisation of the retrieved chunks:
 * candidate sentences are scored against the question with an inverse-frequency
 * weighting, the best two or three are stitched together in reading order, and
 * a tone-appropriate opener/closer is chosen by hashing the question so a given
 * question always yields the same wording while different questions vary.
 *
 * It never invents a fact: every clause in the output is a verbatim sentence
 * from a retrieved chunk.
 */
export class MockProvider implements LLMProvider {
  readonly name = 'mock';

  async answer(request: AnswerRequest): Promise<AnswerResult> {
    const { question, chunks, intent } = request;

    if (chunks.length === 0) {
      return {
        text: this.handoffText(request),
        usedChunkIds: [],
        provider: this.name,
      };
    }

    const queryTerms = new Set(uniqueTerms(tokenize(question)));
    const candidates: Candidate[] = [];

    chunks.forEach((chunk, chunkRank) => {
      // Only the most specific heading segment: the full path starts with the
      // document title, which would match almost anything.
      const leafHeading = chunk.heading.split('›').pop() ?? '';
      const headingTerms = new Set(tokenize(leafHeading));
      splitSentences(chunk.text).forEach((sentence, position) => {
        if (sentence.split(/\s+/).length < 4) return;
        candidates.push({
          text: sentence,
          chunkId: chunk.id,
          chunkRank,
          position,
          score: 0,
          headingTerms,
        });
      });
    });

    if (candidates.length === 0) {
      // Fall back to the highest-scoring chunk verbatim.
      const top = chunks[0]!;
      return {
        text: this.compose(request, [top.text.trim()]),
        usedChunkIds: [top.id],
        provider: this.name,
      };
    }

    // Inverse sentence-frequency: a term appearing in every candidate carries
    // no discriminative signal, so weight rare matches higher.
    const sentenceFreq = new Map<string, number>();
    const candidateTerms = candidates.map((candidate) => {
      const terms = new Set(tokenize(candidate.text));
      for (const term of terms) sentenceFreq.set(term, (sentenceFreq.get(term) ?? 0) + 1);
      return terms;
    });

    candidates.forEach((candidate, index) => {
      const terms = candidateTerms[index]!;
      let overlap = 0;
      for (const term of queryTerms) {
        const df = sentenceFreq.get(term) ?? 1;
        const weight = Math.log(1 + candidates.length / df);
        if (terms.has(term)) overlap += weight;
        // "What are your Saturday hours?" — the word "hours" lives in the
        // section heading, not the sentence, so headings must count too.
        else if (candidate.headingTerms.has(term)) overlap += weight * 0.6;
      }

      // Rank of the parent chunk is a strong prior — BM25 already did the work.
      const chunkBonus = 2.2 / (1 + candidate.chunkRank);
      // Leading sentences in a section usually carry the headline fact.
      const positionBonus = candidate.position === 0 ? 0.45 : 0;
      const words = candidate.text.split(/\s+/).length;
      const lengthPenalty = words > 45 ? (words - 45) * 0.02 : 0;

      let intentBonus = 0;
      // Currency-anchored, not "contains a number" — "90-minute appointment"
      // is not a price and must not outrank the actual price.
      if (intent === 'pricing' && /(AED\s?[\d,]+|\$[\d,]+|USD\s?[\d,]+|£[\d,]+|€[\d,]+)/i.test(candidate.text)) {
        intentBonus += 1.6;
      }
      if (/\b(hours?|open|closed|monday|saturday|sunday|am|pm)\b/i.test(candidate.text) &&
          /\b(hour|open|close|time)\b/i.test(question)) {
        intentBonus += 1.1;
      }

      candidate.score = overlap + chunkBonus + positionBonus + intentBonus - lengthPenalty;
    });

    const selected: Candidate[] = [];
    const seen = new Set<string>();
    const ranked = [...candidates].sort(
      (a, b) => b.score - a.score || a.chunkRank - b.chunkRank || a.position - b.position,
    );

    for (const candidate of ranked) {
      if (selected.length >= 3) break;
      const key = candidate.text.toLowerCase().replace(/\W+/g, '').slice(0, 60);
      if (seen.has(key)) continue;
      // Drop near-duplicates of what we already picked.
      const duplicate = selected.some((chosen) => jaccard(chosen.text, candidate.text) > 0.6);
      if (duplicate) continue;
      // Supporting sentences must be genuinely relevant, not merely present:
      // a weak trailing sentence is what makes extractive answers read like a
      // search-results page rather than a reply.
      if (selected.length >= 1 && candidate.score < ranked[0]!.score * 0.55) break;
      seen.add(key);
      selected.push(candidate);
    }

    // Lead with the single best-matching sentence — that is the actual answer —
    // then present the supporting sentences in reading order, which stops the
    // summary reading as a list of disconnected search hits.
    const [lead, ...supporting] = selected;
    supporting.sort((a, b) => a.chunkRank - b.chunkRank || a.position - b.position);
    const ordered = lead ? [lead, ...supporting] : supporting;

    const sentences = ordered.map((candidate) => ensureTerminated(candidate.text));
    return {
      text: this.compose(request, sentences),
      usedChunkIds: [...new Set(ordered.map((c) => c.chunkId))],
      provider: this.name,
    };
  }

  private compose(request: AnswerRequest, sentences: string[]): string {
    const tone = request.tenant.brand.tone;
    const seed = hash(request.question.toLowerCase().trim());
    const opener = pick(OPENERS[tone] ?? OPENERS.warm, seed);
    const body = sentences.join(' ');

    let text = opener ? `${opener} ${body}` : body;

    // A closer only earns its place when there is a natural next step.
    const wantsCloser =
      request.intent === 'pricing' ||
      request.intent === 'booking' ||
      /\b(service|treatment|package|plan|viewing|appointment)\b/i.test(body);
    if (wantsCloser) {
      const closer = pick(CLOSERS[tone] ?? CLOSERS.warm, seed >>> 3);
      if (closer) text += ` ${closer}`;
    }

    return text.replace(/\s+/g, ' ').trim();
  }

  private handoffText(request: AnswerRequest): string {
    const target = request.tenant.escalation.target;
    const sla = request.tenant.escalation.slaMinutes;
    return (
      `I don't have that information, let me connect you to the team. ` +
      `I've passed your question to ${request.tenant.name} (${target}) along with this ` +
      `conversation — someone will follow up within about ${sla} minutes during opening hours.`
    );
  }

  async extractBooking(request: ExtractBookingRequest): Promise<BookingSlots> {
    const extraction = extractBookingSlots(request.text, {
      services: request.services,
      existing: request.existing,
      ...(request.now ? { now: request.now } : {}),
      ...(request.expecting ? { expecting: request.expecting } : {}),
    });
    return extraction.slots;
  }
}

function ensureTerminated(sentence: string): string {
  const trimmed = sentence.trim().replace(/[,;:]$/, '');
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function jaccard(a: string, b: string): number {
  const setA = new Set(tokenize(a));
  const setB = new Set(tokenize(b));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const term of setA) if (setB.has(term)) intersection++;
  return intersection / (setA.size + setB.size - intersection);
}
