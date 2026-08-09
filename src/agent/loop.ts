import type { AppConfig } from '../config.js';
import type { DB } from '../db/index.js';
import type { LLMProvider } from '../llm/provider.js';
import { gate } from '../rag/confidence.js';
import type { Retriever } from '../rag/retriever.js';
import {
  appendMessage,
  consecutiveFailures,
  createConversation,
  getBookingForConversation,
  getConversation,
  getTenant,
  getTranscript,
  markResolved,
  recordEscalation,
  recordUnanswered,
  saveBooking,
} from '../store.js';
import type {
  BookingSlots,
  ChatResponse,
  Citation,
  RetrievalResult,
  TenantConfig,
} from '../types.js';
import { decideEscalation } from './escalation.js';
import { checkOpen } from './hours.js';
import { detectIntent } from './intent.js';
import { analyzeSentiment } from './sentiment.js';
import { extractBookingSlots, isBookingComplete, missingSlots } from './slots.js';
import { fireBookingWebhook } from './webhook.js';

export interface AgentDeps {
  db: DB;
  retriever: Retriever;
  provider: LLMProvider;
  config: AppConfig;
  /** Injectable clock for deterministic tests. */
  now?: () => Date;
}

export interface HandleMessageInput {
  tenantId: string;
  conversationId?: string;
  message: string;
}

export class TenantNotFoundError extends Error {
  constructor(tenantId: string) {
    super(`unknown tenant: ${tenantId}`);
    this.name = 'TenantNotFoundError';
  }
}

const SLOT_PROMPTS: Record<keyof BookingSlots, (tenant: TenantConfig) => string> = {
  service: (tenant) =>
    `Which would you like — ${formatList(tenant.services.slice(0, 4))}?`,
  preferredDate: () => 'What day suits you best?',
  preferredTime: () => 'And roughly what time works — morning or afternoon?',
  name: () => 'Could I take your name for the booking?',
  phone: () => 'Last thing — what is the best number to confirm on?',
};

function formatList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`;
}

function toCitations(retrieval: RetrievalResult, usedChunkIds: string[]): Citation[] {
  const used = new Set(usedChunkIds);
  return retrieval.results
    .filter((scored) => used.size === 0 || used.has(scored.chunk.id))
    .slice(0, 3)
    .map((scored) => ({
      chunkId: scored.chunk.id,
      documentTitle: scored.documentTitle,
      heading: scored.chunk.heading,
      snippet: truncate(scored.chunk.text, 180),
      score: Math.round(scored.score * 1000) / 1000,
    }));
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

function describeBooking(slots: BookingSlots): string {
  const parts: string[] = [];
  if (slots.service) parts.push(slots.service);
  if (slots.preferredDate) parts.push(`on ${slots.preferredDate}`);
  if (slots.preferredTime) parts.push(`at ${slots.preferredTime}`);
  return parts.join(' ');
}

/**
 * One user turn, end to end.
 *
 * Order is deliberate: intent and sentiment are computed before retrieval so
 * an explicit "get me a human" never waits on a search, and the confidence
 * gate is evaluated before the LLM is called at all so an ungrounded question
 * cannot become a hallucinated answer.
 */
export async function handleMessage(
  deps: AgentDeps,
  input: HandleMessageInput,
): Promise<ChatResponse> {
  const { db, retriever, provider, config } = deps;
  const now = deps.now?.() ?? new Date();

  const tenant = getTenant(db, input.tenantId);
  if (!tenant) throw new TenantNotFoundError(input.tenantId);

  const message = input.message.trim();
  if (!message) throw new Error('message must not be empty');

  // Cross-tenant conversation ids resolve to undefined and start a fresh
  // conversation rather than leaking another business's history.
  const existing = input.conversationId
    ? getConversation(db, tenant.id, input.conversationId)
    : undefined;
  const conversationId = existing?.id ?? createConversation(db, tenant.id);

  const history = getTranscript(db, tenant.id, conversationId);
  const priorFailures = consecutiveFailures(db, tenant.id, conversationId);

  appendMessage(db, {
    tenantId: tenant.id,
    conversationId,
    role: 'user',
    content: message,
  });

  const { intent } = detectIntent(message);
  const sentiment = analyzeSentiment(message);
  const retrieval = retriever.retrieve(tenant.id, message, config.topK);
  const decision = gate(retrieval, config.confidenceThreshold);

  const pendingBooking = getBookingForConversation(db, tenant.id, conversationId);
  const bookingInProgress =
    pendingBooking !== undefined && pendingBooking.status === 'pending';

  let reply = '';
  let citations: Citation[] = [];
  let booking = pendingBooking;
  let bookingActive = false;

  // ---- booking / slot filling ------------------------------------------
  if (intent === 'booking' || bookingInProgress) {
    bookingActive = true;
    const existingSlots: BookingSlots = pendingBooking
      ? {
          ...(pendingBooking.name ? { name: pendingBooking.name } : {}),
          ...(pendingBooking.phone ? { phone: pendingBooking.phone } : {}),
          ...(pendingBooking.service ? { service: pendingBooking.service } : {}),
          ...(pendingBooking.preferredDate ? { preferredDate: pendingBooking.preferredDate } : {}),
          ...(pendingBooking.preferredTime ? { preferredTime: pendingBooking.preferredTime } : {}),
        }
      : {};

    // The slot we asked for last turn tells the extractor how to read a bare
    // reply like "Tuesday" or "Aisha Rahman".
    const expecting = missingSlots(existingSlots)[0];
    const { issues } = extractBookingSlots(message, {
      services: tenant.services,
      existing: existingSlots,
      now,
      ...(expecting ? { expecting } : {}),
    });
    const slots = await provider.extractBooking({
      text: message,
      services: tenant.services,
      existing: existingSlots,
      now,
      ...(expecting ? { expecting } : {}),
    });

    const complete = isBookingComplete(slots);
    booking = saveBooking(db, tenant.id, conversationId, slots, complete ? 'confirmed' : 'pending');

    if (complete) {
      const outcome = await fireBookingWebhook(db, tenant, booking, {
        ...(config.bookingWebhookUrl ? { url: config.bookingWebhookUrl } : {}),
        demoMode: config.demoMode,
      });
      markResolved(db, conversationId);
      reply =
        `Done — I have you down for ${describeBooking(slots)}, under ${slots.name}. ` +
        `We will confirm on ${slots.phone}. ` +
        (outcome.delivered
          ? 'The team has been notified.'
          : 'The team will confirm shortly.');
    } else {
      const missing = missingSlots(slots);
      const nextSlot = missing[0]!;
      const validationNote = issues.length > 0 ? `${issues[0]!.message} ` : '';
      const ack = summariseKnown(slots, tenant);
      reply = `${validationNote}${ack}${SLOT_PROMPTS[nextSlot](tenant)}`;
    }
  }

  // ---- escalation policy -------------------------------------------------
  const escalation = decideEscalation({
    intent,
    grounded: bookingActive ? true : decision.grounded,
    confidence: decision.confidence,
    sentimentScore: sentiment.score,
    consecutiveFailures: priorFailures,
    negativeSentimentThreshold: config.negativeSentimentThreshold,
  });

  // ---- answering ---------------------------------------------------------
  if (!bookingActive) {
    if (intent === 'human_handoff' || intent === 'complaint') {
      reply = handoffReply(tenant, now, intent === 'complaint');
    } else if (decision.grounded) {
      const answer = await provider.answer({
        question: message,
        tenant,
        intent,
        chunks: retrieval.results.map((scored) => ({
          id: scored.chunk.id,
          heading: scored.chunk.heading,
          documentTitle: scored.documentTitle,
          text: scored.chunk.text,
          score: scored.score,
        })),
        history,
      });
      reply = answer.text;
      citations = toCitations(retrieval, answer.usedChunkIds);
    } else {
      // The refusal path. No LLM call is made — there is nothing to ground on.
      recordUnanswered(db, tenant.id, message, decision.confidence);
      reply = refusalReply(tenant, now);
    }
  }

  if (escalation.escalate) {
    const transcript = [...history, { role: 'user' as const, content: message }];
    recordEscalation(db, {
      tenantId: tenant.id,
      conversationId,
      reason: escalation.reason!,
      reasons: escalation.reasons,
      intent,
      sentiment: sentiment.score,
      lastQuestion: message,
      transcript,
      details: {
        confidence: decision.confidence,
        coverage: retrieval.coverage,
        matchedTerms: retrieval.matchedTerms,
        capturedBooking: booking ?? null,
        sentimentHits: sentiment.hits,
      },
      target: tenant.escalation.target,
    });
  }

  const agentCitations = citations;
  appendMessage(db, {
    tenantId: tenant.id,
    conversationId,
    role: 'agent',
    content: reply,
    intent,
    confidence: decision.confidence,
    grounded: bookingActive ? true : decision.grounded,
    citations: agentCitations,
  });

  const response: ChatResponse = {
    conversationId,
    reply,
    intent,
    confidence: Math.round(decision.confidence * 1000) / 1000,
    grounded: bookingActive ? true : decision.grounded,
    citations: agentCitations,
    escalated: escalation.escalate,
    missingSlots: booking && booking.status === 'pending' ? missingSlots(booking) : [],
    retrieval: {
      queryTerms: retrieval.queryTerms,
      matchedTerms: retrieval.matchedTerms,
      coverage: Math.round(retrieval.coverage * 1000) / 1000,
      chunks: retrieval.results.map((scored) => ({
        id: scored.chunk.id,
        heading: scored.chunk.heading || scored.documentTitle,
        score: Math.round(scored.score * 1000) / 1000,
        documentTitle: scored.documentTitle,
      })),
    },
    provider: provider.name,
  };
  if (escalation.reason) response.escalationReason = escalation.reason;
  if (booking) response.booking = booking;

  return response;
}

function summariseKnown(slots: BookingSlots, tenant: TenantConfig): string {
  const known = describeBooking(slots);
  if (!known) return `Happy to get that booked for ${tenant.name}. `;
  return `Great — ${known}. `;
}

function handoffReply(tenant: TenantConfig, now: Date, isComplaint: boolean): string {
  const state = checkOpen(tenant, now);
  const lead = isComplaint
    ? `I'm sorry — that is not the experience ${tenant.name} wants you to have.`
    : `Of course.`;
  const availability = state.open
    ? `Someone is available now and will pick this up within about ${tenant.escalation.slaMinutes} minutes.`
    : `We are closed right now — the team opens ${state.nextOpen ?? 'shortly'} and will come back to you then.`;
  return `${lead} I am passing this to the ${tenant.name} team (${tenant.escalation.target}) with the full conversation so you do not have to repeat yourself. ${availability}`;
}

function refusalReply(tenant: TenantConfig, now: Date): string {
  const state = checkOpen(tenant, now);
  const availability = state.open
    ? `They usually reply within about ${tenant.escalation.slaMinutes} minutes.`
    : `They will reply when we open ${state.nextOpen ?? 'next'}.`;
  return (
    `I don't have that information, let me connect you to the team. ` +
    `I have sent your question to ${tenant.name} (${tenant.escalation.target}) along with this conversation. ${availability}`
  );
}
