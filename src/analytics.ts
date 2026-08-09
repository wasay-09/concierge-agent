import type { DB } from './db/index.js';

export interface TenantAnalytics {
  conversations: number;
  userMessages: number;
  agentMessages: number;
  escalatedConversations: number;
  /** Share of conversations handled end-to-end with no human handoff. */
  deflectionRate: number;
  escalationRate: number;
  /** Mean user turns in a conversation that never escalated. */
  avgMessagesToResolution: number;
  groundedAnswerRate: number;
  avgConfidence: number;
  bookings: number;
  confirmedBookings: number;
  contentGaps: number;
}

function ratio(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 1000) / 1000;
}

/**
 * The numbers a client actually asks about in month two:
 * "how many tickets did this stop reaching us, and how often did it give up?"
 */
export function tenantAnalytics(db: DB, tenantId: string): TenantAnalytics {
  const conversations = db
    .prepare<[string], { total: number; escalated: number }>(
      `SELECT COUNT(*) AS total, COALESCE(SUM(escalated), 0) AS escalated
         FROM conversations WHERE tenant_id = ?`,
    )
    .get(tenantId) ?? { total: 0, escalated: 0 };

  const messages = db
    .prepare<[string], { user_messages: number; agent_messages: number }>(
      `SELECT
         COALESCE(SUM(CASE WHEN role = 'user' THEN 1 ELSE 0 END), 0)  AS user_messages,
         COALESCE(SUM(CASE WHEN role = 'agent' THEN 1 ELSE 0 END), 0) AS agent_messages
       FROM messages WHERE tenant_id = ?`,
    )
    .get(tenantId) ?? { user_messages: 0, agent_messages: 0 };

  const grounding = db
    .prepare<[string], { total: number; grounded: number; avg_conf: number | null }>(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(grounded), 0) AS grounded,
              AVG(confidence) AS avg_conf
         FROM messages
        WHERE tenant_id = ? AND role = 'agent' AND grounded IS NOT NULL`,
    )
    .get(tenantId) ?? { total: 0, grounded: 0, avg_conf: null };

  const resolvedTurns = db
    .prepare<[string], { avg_turns: number | null }>(
      `SELECT AVG(turns) AS avg_turns FROM (
         SELECT c.id, COUNT(m.id) AS turns
           FROM conversations c
           JOIN messages m ON m.conversation_id = c.id AND m.role = 'user'
          WHERE c.tenant_id = ? AND c.escalated = 0
          GROUP BY c.id
       )`,
    )
    .get(tenantId) ?? { avg_turns: null };

  const bookings = db
    .prepare<[string], { total: number; confirmed: number }>(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END), 0) AS confirmed
         FROM bookings WHERE tenant_id = ?`,
    )
    .get(tenantId) ?? { total: 0, confirmed: 0 };

  const gaps = db
    .prepare<[string], { total: number }>(
      'SELECT COUNT(DISTINCT normalized) AS total FROM unanswered WHERE tenant_id = ?',
    )
    .get(tenantId) ?? { total: 0 };

  const deflected = conversations.total - conversations.escalated;

  return {
    conversations: conversations.total,
    userMessages: messages.user_messages,
    agentMessages: messages.agent_messages,
    escalatedConversations: conversations.escalated,
    deflectionRate: ratio(deflected, conversations.total),
    escalationRate: ratio(conversations.escalated, conversations.total),
    avgMessagesToResolution: Math.round((resolvedTurns.avg_turns ?? 0) * 100) / 100,
    groundedAnswerRate: ratio(grounding.grounded, grounding.total),
    avgConfidence: Math.round((grounding.avg_conf ?? 0) * 1000) / 1000,
    bookings: bookings.total,
    confirmedBookings: bookings.confirmed,
    contentGaps: gaps.total,
  };
}
