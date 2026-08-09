/** Shared domain types. */

export type Intent =
  | 'question'
  | 'booking'
  | 'complaint'
  | 'pricing'
  | 'human_handoff';

export type EscalationReason =
  | 'low_confidence'
  | 'negative_sentiment'
  | 'user_requested_human'
  | 'complaint'
  | 'repeated_failure';

export interface BusinessHours {
  /** 0 = Sunday … 6 = Saturday. Absent day = closed. */
  [day: string]: { open: string; close: string } | undefined;
}

export interface TenantBrand {
  primaryColor: string;
  accentColor: string;
  bubbleIcon: string;
  greeting: string;
  tone: 'warm' | 'professional' | 'concise' | 'friendly';
  languages: string[];
  suggestedQuestions: string[];
}

export interface TenantEscalation {
  channel: 'email' | 'webhook' | 'phone';
  target: string;
  slaMinutes: number;
}

export interface TenantConfig {
  id: string;
  name: string;
  industry: string;
  timezone: string;
  locale: string;
  brand: TenantBrand;
  hours: BusinessHours;
  escalation: TenantEscalation;
  /** Services offered — used to validate the `service` booking slot. */
  services: string[];
  bookingWebhookUrl?: string;
}

export interface DocumentRecord {
  id: string;
  tenantId: string;
  title: string;
  source: string;
  createdAt: string;
}

export interface ChunkRecord {
  id: string;
  tenantId: string;
  documentId: string;
  ordinal: number;
  heading: string;
  text: string;
  length: number;
}

export interface ScoredChunk {
  chunk: ChunkRecord;
  score: number;
  /** Per-term BM25 contributions — powers the retrieval inspector. */
  termScores: Record<string, number>;
  documentTitle: string;
}

export interface RetrievalResult {
  results: ScoredChunk[];
  /** Distinct, non-stopword query terms. */
  queryTerms: string[];
  /** Query terms that matched at least one indexed chunk. */
  matchedTerms: string[];
  /** Fraction of query terms present in the tenant's index. */
  coverage: number;
  /** Theoretical BM25 ceiling for this query — used to normalise the score. */
  maxPossibleScore: number;
  topScore: number;
  /** Composite grounding confidence in [0, 1]. */
  confidence: number;
}

export interface Citation {
  chunkId: string;
  documentTitle: string;
  heading: string;
  snippet: string;
  score: number;
}

export interface BookingSlots {
  name?: string;
  phone?: string;
  service?: string;
  preferredDate?: string;
  preferredTime?: string;
}

export interface BookingRecord extends BookingSlots {
  id: string;
  tenantId: string;
  conversationId: string;
  status: 'pending' | 'confirmed';
  createdAt: string;
}

export interface ChatTurn {
  role: 'user' | 'agent';
  content: string;
  createdAt?: string;
}

export interface ChatResponse {
  conversationId: string;
  reply: string;
  intent: Intent;
  confidence: number;
  grounded: boolean;
  citations: Citation[];
  escalated: boolean;
  escalationReason?: EscalationReason;
  booking?: BookingRecord;
  missingSlots: (keyof BookingSlots)[];
  retrieval: {
    queryTerms: string[];
    matchedTerms: string[];
    coverage: number;
    chunks: { id: string; heading: string; score: number; documentTitle: string }[];
  };
  provider: string;
}
