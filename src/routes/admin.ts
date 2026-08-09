import type { FastifyInstance } from 'fastify';
import type { AgentDeps } from '../agent/loop.js';
import { tenantAnalytics } from '../analytics.js';
import {
  getMessages,
  getTenant,
  listBookings,
  listEscalations,
  listEvents,
  topContentGaps,
} from '../store.js';
import { requireAdmin } from './auth.js';

interface TenantQuery {
  tenant?: string;
  limit?: string;
}

export async function registerAdminRoutes(server: FastifyInstance, deps: AgentDeps): Promise<void> {
  server.addHook('preHandler', async (request, reply) => {
    if (!request.url.startsWith('/api/admin')) return;
    if (!requireAdmin(request, reply, deps.config)) return reply;
  });

  const resolveTenant = (
    query: TenantQuery,
  ): { tenantId: string } | { error: string; code: number } => {
    const tenantId = query.tenant;
    if (!tenantId) return { error: 'tenant query parameter is required', code: 400 };
    if (!getTenant(deps.db, tenantId)) return { error: 'tenant not found', code: 404 };
    return { tenantId };
  };

  server.get<{ Querystring: TenantQuery }>('/api/admin/overview', async (request, reply) => {
    const resolved = resolveTenant(request.query);
    if ('error' in resolved) return reply.code(resolved.code).send({ error: resolved.error });

    return {
      tenantId: resolved.tenantId,
      analytics: tenantAnalytics(deps.db, resolved.tenantId),
      contentGaps: topContentGaps(deps.db, resolved.tenantId, 10),
      recentEscalations: listEscalations(deps.db, resolved.tenantId, 5).map(summariseEscalation),
      recentBookings: listBookings(deps.db, resolved.tenantId, 5),
    };
  });

  server.get<{ Querystring: TenantQuery }>('/api/admin/conversations', async (request, reply) => {
    const resolved = resolveTenant(request.query);
    if ('error' in resolved) return reply.code(resolved.code).send({ error: resolved.error });

    const limit = Math.min(Number(request.query.limit ?? 50) || 50, 200);
    const rows = deps.db
      .prepare<
        [string, number],
        {
          id: string;
          started_at: string;
          updated_at: string;
          escalated: number;
          resolved: number;
          turns: number;
          preview: string;
        }
      >(
        `SELECT c.id, c.started_at, c.updated_at, c.escalated, c.resolved,
                (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS turns,
                COALESCE((SELECT m.content FROM messages m
                           WHERE m.conversation_id = c.id AND m.role = 'user'
                           ORDER BY m.created_at ASC LIMIT 1), '') AS preview
           FROM conversations c
          WHERE c.tenant_id = ?
          ORDER BY c.updated_at DESC
          LIMIT ?`,
      )
      .all(resolved.tenantId, limit);

    return { conversations: rows };
  });

  server.get<{ Querystring: TenantQuery; Params: { id: string } }>(
    '/api/admin/conversations/:id',
    async (request, reply) => {
      const resolved = resolveTenant(request.query);
      if ('error' in resolved) return reply.code(resolved.code).send({ error: resolved.error });

      const messages = getMessages(deps.db, resolved.tenantId, request.params.id);
      if (messages.length === 0) return reply.code(404).send({ error: 'conversation not found' });

      return {
        conversationId: request.params.id,
        messages: messages.map((message) => ({
          ...message,
          citations: message.citations ? JSON.parse(message.citations) : [],
          grounded: message.grounded === null ? null : message.grounded === 1,
        })),
      };
    },
  );

  server.get<{ Querystring: TenantQuery }>('/api/admin/bookings', async (request, reply) => {
    const resolved = resolveTenant(request.query);
    if ('error' in resolved) return reply.code(resolved.code).send({ error: resolved.error });
    return { bookings: listBookings(deps.db, resolved.tenantId) };
  });

  server.get<{ Querystring: TenantQuery }>('/api/admin/escalations', async (request, reply) => {
    const resolved = resolveTenant(request.query);
    if ('error' in resolved) return reply.code(resolved.code).send({ error: resolved.error });
    return {
      escalations: listEscalations(deps.db, resolved.tenantId).map((row) => ({
        ...summariseEscalation(row),
        transcript: JSON.parse(row.transcript),
        details: JSON.parse(row.details),
      })),
    };
  });

  /** The upsell hook: questions customers ask that the KB cannot answer. */
  server.get<{ Querystring: TenantQuery }>('/api/admin/content-gaps', async (request, reply) => {
    const resolved = resolveTenant(request.query);
    if ('error' in resolved) return reply.code(resolved.code).send({ error: resolved.error });
    return { contentGaps: topContentGaps(deps.db, resolved.tenantId, 50) };
  });

  server.get<{ Querystring: TenantQuery }>('/api/admin/events', async (request, reply) => {
    const resolved = resolveTenant(request.query);
    if ('error' in resolved) return reply.code(resolved.code).send({ error: resolved.error });
    return {
      events: listEvents(deps.db, resolved.tenantId).map((event) => ({
        ...event,
        payload: JSON.parse(event.payload),
      })),
    };
  });
}

function summariseEscalation(row: {
  id: string;
  conversation_id: string;
  reason: string;
  intent: string;
  sentiment: number;
  last_question: string;
  target: string;
  created_at: string;
}): Record<string, unknown> {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    reason: row.reason,
    intent: row.intent,
    sentiment: row.sentiment,
    lastQuestion: row.last_question,
    target: row.target,
    createdAt: row.created_at,
  };
}
