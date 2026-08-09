import type { BookingSlots, ChatTurn, Intent, TenantConfig } from '../types.js';

export interface AnswerContextChunk {
  id: string;
  heading: string;
  documentTitle: string;
  text: string;
  score: number;
}

export interface AnswerRequest {
  question: string;
  tenant: TenantConfig;
  intent: Intent;
  /** Retrieved context. MUST be the only source of facts in the answer. */
  chunks: AnswerContextChunk[];
  history: ChatTurn[];
}

export interface AnswerResult {
  text: string;
  /** Chunks the answer actually drew on — drives which citations are shown. */
  usedChunkIds: string[];
  provider: string;
}

export interface ExtractBookingRequest {
  text: string;
  services: string[];
  existing: BookingSlots;
  now?: Date;
  /** The slot the agent just asked for, so bare replies resolve correctly. */
  expecting?: keyof BookingSlots;
}

/**
 * The single seam between the agent and any language model.
 *
 * `MockProvider` implements it with deterministic extractive summarisation
 * (zero API keys, fully offline); `AnthropicProvider` implements it against
 * the Claude API. Nothing else in the codebase knows which one is in play.
 */
export interface LLMProvider {
  readonly name: string;
  answer(request: AnswerRequest): Promise<AnswerResult>;
  extractBooking(request: ExtractBookingRequest): Promise<BookingSlots>;
}
