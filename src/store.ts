import { randomUUID } from 'node:crypto';
import type { DB } from './db/index.js';
import { tokenize } from './rag/tokenize.js';
import type {
  BookingRecord,
  BookingSlots,
  Citation,
  ChatTurn,
  EscalationReason,
  Intent,
  TenantConfig,
} from './types.js';

// --------------------------------------------------------------------------
// Tenants
// --------------------------------------------------------------------------

export function upsertTenant(db: DB, tenant: TenantConfig): void {
  db.prepare(
    `INSERT INTO tenants (id, name, config, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, config = excluded.config`,
  ).run(tenant.id, tenant.name, JSON.stringify(tenant), new Date().toISOString());
}

export function getTenant(db: DB, tenantId: string): TenantConfig | undefined {
  const row = db
    .prepare<[string], { config: string }>('SELECT config FROM tenants WHERE id = ?')
    .get(tenantId);
  return row ? (JSON.parse(row.config) as TenantConfig) : undefined;
}

export function listTenants(db: DB): TenantConfig[] {
  return db
    .prepare<[], { config: string }>('SELECT config FROM tenants ORDER BY name')
    .all()
    .map((row) => JSON.parse(row.config) as TenantConfig);
}

// --------------------------------------------------------------------------
// Conversations & messages
// --------------------------------------------------------------------------

export interface ConversationRow {
  id: string;
  tenant_id: string;
  started_at: string;
  updated_at: string;
  resolved: number;
  escalated: number;
}

export function createConversation(db: DB, tenantId: string): string {
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO conversations (id, tenant_id, started_at, updated_at) VALUES (?, ?, ?, ?)',
  ).run(id, tenantId, now, now);
  return id;
}

/**
 * Scoped by tenant on purpose: passing another tenant's conversation id
 * returns undefined rather than leaking the conversation.
 */
export function getConversation(
  db: DB,
  tenantId: string,
  conversationId: string,
): ConversationRow | undefined {
  return db
    .prepare<[string, string], ConversationRow>(
      'SELECT * FROM conversations WHERE id = ? AND tenant_id = ?',
    )
    .get(conversationId, tenantId);
}

export interface AppendMessageInput {
  tenantId: string;
  conversationId: string;
  role: 'user' | 'agent';
  content: string;
  intent?: Intent;
  confidence?: number;
  grounded?: boolean;
  citations?: Citation[];
}

export function appendMessage(db: DB, input: AppendMessageInput): string {
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO messages
       (id, tenant_id, conversation_id, role, content, intent, confidence, grounded, citations, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.tenantId,
    input.conversationId,
    input.role,
    input.content,
    input.intent ?? null,
    input.confidence ?? null,
    input.grounded === undefined ? null : input.grounded ? 1 : 0,
    input.citations ? JSON.stringify(input.citations) : null,
    now,
  );
  db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, input.conversationId);
  return id;
}

export interface MessageRow {
  id: string;
  role: 'user' | 'agent';
  content: string;
  intent: Intent | null;
  confidence: number | null;
  grounded: number | null;
  citations: string | null;
  created_at: string;
}

export function getMessages(db: DB, tenantId: string, conversationId: string): MessageRow[] {
  return db
    .prepare<[string, string], MessageRow>(
      `SELECT id, role, content, intent, confidence, grounded, citations, created_at
         FROM messages WHERE tenant_id = ? AND conversation_id = ?
        ORDER BY created_at ASC, rowid ASC`,
    )
    .all(tenantId, conversationId);
}

export function getTranscript(db: DB, tenantId: string, conversationId: string): ChatTurn[] {
  return getMessages(db, tenantId, conversationId).map((row) => ({
    role: row.role,
    content: row.content,
    createdAt: row.created_at,
  }));
}

/** How many of the most recent agent replies in a row failed the gate. */
export function consecutiveFailures(db: DB, tenantId: string, conversationId: string): number {
  const rows = db
    .prepare<[string, string], { grounded: number | null }>(
      `SELECT grounded FROM messages
        WHERE tenant_id = ? AND conversation_id = ? AND role = 'agent' AND grounded IS NOT NULL
        ORDER BY created_at DESC, rowid DESC LIMIT 10`,
    )
    .all(tenantId, conversationId);

  let count = 0;
  for (const row of rows) {
    if (row.grounded === 0) count++;
    else break;
  }
  return count;
}

export function markEscalated(db: DB, conversationId: string): void {
  db.prepare('UPDATE conversations SET escalated = 1 WHERE id = ?').run(conversationId);
}

export function markResolved(db: DB, conversationId: string): void {
  db.prepare('UPDATE conversations SET resolved = 1 WHERE id = ?').run(conversationId);
}

// --------------------------------------------------------------------------
// Bookings
// --------------------------------------------------------------------------

interface BookingRow {
  id: string;
  tenant_id: string;
  conversation_id: string;
  name: string | null;
  phone: string | null;
  service: string | null;
  preferred_date: string | null;
  preferred_time: string | null;
  status: 'pending' | 'confirmed';
  created_at: string;
}

function toBooking(row: BookingRow): BookingRecord {
  const record: BookingRecord = {
    id: row.id,
    tenantId: row.tenant_id,
    conversationId: row.conversation_id,
    status: row.status,
    createdAt: row.created_at,
  };
  if (row.name) record.name = row.name;
  if (row.phone) record.phone = row.phone;
  if (row.service) record.service = row.service;
  if (row.preferred_date) record.preferredDate = row.preferred_date;
  if (row.preferred_time) record.preferredTime = row.preferred_time;
  return record;
}

export function getBookingForConversation(
  db: DB,
  tenantId: string,
  conversationId: string,
): BookingRecord | undefined {
  const row = db
    .prepare<[string, string], BookingRow>(
      `SELECT * FROM bookings WHERE tenant_id = ? AND conversation_id = ?
        ORDER BY created_at DESC LIMIT 1`,
    )
    .get(tenantId, conversationId);
  return row ? toBooking(row) : undefined;
}

export function saveBooking(
  db: DB,
  tenantId: string,
  conversationId: string,
  slots: BookingSlots,
  status: 'pending' | 'confirmed',
): BookingRecord {
  const existing = getBookingForConversation(db, tenantId, conversationId);
  const id = existing?.id ?? randomUUID();
  const createdAt = existing?.createdAt ?? new Date().toISOString();

  db.prepare(
    `INSERT INTO bookings
       (id, tenant_id, conversation_id, name, phone, service, preferred_date, preferred_time, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name, phone = excluded.phone, service = excluded.service,
       preferred_date = excluded.preferred_date, preferred_time = excluded.preferred_time,
       status = excluded.status`,
  ).run(
    id,
    tenantId,
    conversationId,
    slots.name ?? null,
    slots.phone ?? null,
    slots.service ?? null,
    slots.preferredDate ?? null,
    slots.preferredTime ?? null,
    status,
    createdAt,
  );

  return { id, tenantId, conversationId, status, createdAt, ...slots };
}

export function listBookings(db: DB, tenantId: string, limit = 100): BookingRecord[] {
  return db
    .prepare<[string, number], BookingRow>(
      'SELECT * FROM bookings WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?',
    )
    .all(tenantId, limit)
    .map(toBooking);
}

// --------------------------------------------------------------------------
// Escalations
// --------------------------------------------------------------------------

export interface EscalationInput {
  tenantId: string;
  conversationId: string;
  reason: EscalationReason;
  reasons: EscalationReason[];
  intent: Intent;
  sentiment: number;
  lastQuestion: string;
  transcript: ChatTurn[];
  details: Record<string, unknown>;
  target: string;
}

export function recordEscalation(db: DB, input: EscalationInput): string {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO escalations
       (id, tenant_id, conversation_id, reason, intent, sentiment, last_question, transcript, details, target, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.tenantId,
    input.conversationId,
    input.reason,
    input.intent,
    input.sentiment,
    input.lastQuestion,
    JSON.stringify(input.transcript),
    JSON.stringify({ ...input.details, reasons: input.reasons }),
    input.target,
    new Date().toISOString(),
  );
  markEscalated(db, input.conversationId);
  return id;
}

export interface EscalationRow {
  id: string;
  conversation_id: string;
  reason: string;
  intent: string;
  sentiment: number;
  last_question: string;
  transcript: string;
  details: string;
  target: string;
  created_at: string;
}

export function listEscalations(db: DB, tenantId: string, limit = 100): EscalationRow[] {
  return db
    .prepare<[string, number], EscalationRow>(
      'SELECT * FROM escalations WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?',
    )
    .all(tenantId, limit);
}

// --------------------------------------------------------------------------
// Content gaps
// --------------------------------------------------------------------------

/** Normalising to sorted stems groups "how much is whitening" with
 *  "whitening — how much?" in the content-gap report. */
export function normalizeQuestion(question: string): string {
  return [...new Set(tokenize(question))].sort().join(' ');
}

export function recordUnanswered(
  db: DB,
  tenantId: string,
  question: string,
  confidence: number,
): void {
  db.prepare(
    'INSERT INTO unanswered (id, tenant_id, question, normalized, confidence, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    randomUUID(),
    tenantId,
    question,
    normalizeQuestion(question),
    confidence,
    new Date().toISOString(),
  );
}

export interface ContentGap {
  question: string;
  normalized: string;
  count: number;
  avgConfidence: number;
  lastAsked: string;
}

export function topContentGaps(db: DB, tenantId: string, limit = 20): ContentGap[] {
  return db
    .prepare<[string, number], ContentGap>(
      `SELECT
         MAX(question)      AS question,
         normalized         AS normalized,
         COUNT(*)           AS count,
         AVG(confidence)    AS avgConfidence,
         MAX(created_at)    AS lastAsked
       FROM unanswered
      WHERE tenant_id = ?
      GROUP BY normalized
      ORDER BY count DESC, lastAsked DESC
      LIMIT ?`,
    )
    .all(tenantId, limit);
}

// --------------------------------------------------------------------------
// Events (webhook log)
// --------------------------------------------------------------------------

export function logEvent(
  db: DB,
  tenantId: string,
  type: string,
  payload: unknown,
  delivery: string,
): void {
  db.prepare(
    'INSERT INTO events (id, tenant_id, type, payload, delivery, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(randomUUID(), tenantId, type, JSON.stringify(payload), delivery, new Date().toISOString());
}

export interface EventRow {
  id: string;
  type: string;
  payload: string;
  delivery: string;
  created_at: string;
}

export function listEvents(db: DB, tenantId: string, limit = 50): EventRow[] {
  return db
    .prepare<[string, number], EventRow>(
      'SELECT id, type, payload, delivery, created_at FROM events WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?',
    )
    .all(tenantId, limit);
}
