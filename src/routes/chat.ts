import type { FastifyInstance } from 'fastify';
import { handleMessage, TenantNotFoundError, type AgentDeps } from '../agent/loop.js';
import { ingestDocument } from '../rag/ingest.js';
import { getTenant, listTenants } from '../store.js';
import { requireAdmin } from './auth.js';

interface ChatBody {
  tenantId?: string;
  conversationId?: string;
  message?: string;
}

interface IngestBody {
  tenantId?: string;
  title?: string;
  source?: string;
  content?: string;
}

export async function registerChatRoutes(server: FastifyInstance, deps: AgentDeps): Promise<void> {
  /** Public tenant list — brand config only, never knowledge or transcripts. */
  server.get('/api/tenants', async () => ({
    tenants: listTenants(deps.db).map((tenant) => ({
      id: tenant.id,
      name: tenant.name,
      industry: tenant.industry,
      brand: tenant.brand,
      hours: tenant.hours,
      services: tenant.services,
      timezone: tenant.timezone,
    })),
  }));

  server.get<{ Params: { id: string } }>('/api/tenants/:id', async (request, reply) => {
    const tenant = getTenant(deps.db, request.params.id);
    if (!tenant) return reply.code(404).send({ error: 'tenant not found' });
    return {
      id: tenant.id,
      name: tenant.name,
      industry: tenant.industry,
      brand: tenant.brand,
      hours: tenant.hours,
      services: tenant.services,
      timezone: tenant.timezone,
    };
  });

  server.post<{ Body: ChatBody }>('/api/chat', async (request, reply) => {
    const { tenantId, conversationId, message } = request.body ?? {};

    if (typeof tenantId !== 'string' || tenantId.length === 0) {
      return reply.code(400).send({ error: 'tenantId is required' });
    }
    if (typeof message !== 'string' || message.trim().length === 0) {
      return reply.code(400).send({ error: 'message is required' });
    }
    if (message.length > 4000) {
      return reply.code(400).send({ error: 'message too long (max 4000 characters)' });
    }

    try {
      return await handleMessage(deps, {
        tenantId,
        message,
        ...(typeof conversationId === 'string' ? { conversationId } : {}),
      });
    } catch (error) {
      if (error instanceof TenantNotFoundError) {
        return reply.code(404).send({ error: 'tenant not found' });
      }
      request.log.error(error);
      return reply.code(500).send({ error: 'internal error' });
    }
  });

  /** Retrieval inspector — what the retriever saw, with per-term scores. */
  server.get<{ Querystring: { tenant?: string; q?: string; k?: string } }>(
    '/api/search',
    async (request, reply) => {
      const tenantId = request.query.tenant;
      const query = request.query.q;
      if (!tenantId || !query) {
        return reply.code(400).send({ error: 'tenant and q are required' });
      }
      if (!getTenant(deps.db, tenantId)) {
        return reply.code(404).send({ error: 'tenant not found' });
      }

      const topK = Math.min(Math.max(Number(request.query.k ?? deps.config.topK) || 4, 1), 20);
      const result = deps.retriever.retrieve(tenantId, query, topK);

      return {
        query,
        tenantId,
        queryTerms: result.queryTerms,
        matchedTerms: result.matchedTerms,
        coverage: result.coverage,
        confidence: result.confidence,
        grounded: result.confidence >= deps.config.confidenceThreshold,
        threshold: deps.config.confidenceThreshold,
        maxPossibleScore: result.maxPossibleScore,
        results: result.results.map((scored) => ({
          chunkId: scored.chunk.id,
          documentTitle: scored.documentTitle,
          heading: scored.chunk.heading,
          score: scored.score,
          termScores: scored.termScores,
          text: scored.chunk.text,
        })),
      };
    },
  );

  /** Ingest a document for a tenant. Admin-token protected when configured. */
  server.post<{ Body: IngestBody }>('/api/ingest', async (request, reply) => {
    if (!requireAdmin(request, reply, deps.config)) return reply;

    const { tenantId, title, source, content } = request.body ?? {};
    if (!tenantId || !title || !content) {
      return reply.code(400).send({ error: 'tenantId, title and content are required' });
    }
    if (!getTenant(deps.db, tenantId)) {
      return reply.code(404).send({ error: 'tenant not found' });
    }

    const result = ingestDocument(deps.db, {
      tenantId,
      title,
      source: source ?? 'api',
      content,
      maxTokens: deps.config.chunkMaxTokens,
      overlapTokens: deps.config.chunkOverlapTokens,
    });
    return reply.code(201).send(result);
  });
}
