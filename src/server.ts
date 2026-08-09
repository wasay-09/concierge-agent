import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { config as defaultConfig, type AppConfig } from './config.js';
import { openDatabase, type DB } from './db/index.js';
import { createProvider } from './llm/index.js';
import type { LLMProvider } from './llm/provider.js';
import { Bm25Retriever, HybridRetriever, type Retriever } from './rag/retriever.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerChatRoutes } from './routes/chat.js';
import { seedIfEmpty } from './tenants/seed.js';

export interface BuildOptions {
  config?: AppConfig;
  db?: DB;
  provider?: LLMProvider;
  logger?: boolean;
}

export interface App {
  server: FastifyInstance;
  db: DB;
  retriever: Retriever;
  provider: LLMProvider;
  config: AppConfig;
}

function resolvePublicDir(): string | undefined {
  const candidates = [
    fileURLToPath(new URL('../public', import.meta.url)),
    fileURLToPath(new URL('../../public', import.meta.url)),
  ];
  return candidates.find((path) => existsSync(path));
}

function resolveDocsDir(): string | undefined {
  const candidates = [
    fileURLToPath(new URL('../docs', import.meta.url)),
    fileURLToPath(new URL('../../docs', import.meta.url)),
  ];
  return candidates.find((path) => existsSync(path));
}

export async function buildApp(options: BuildOptions = {}): Promise<App> {
  const config = options.config ?? defaultConfig;
  const db = options.db ?? openDatabase(config.databasePath);

  if (config.seedOnBoot) seedIfEmpty(db);

  const bm25 = new Bm25Retriever(db, { k1: config.bm25K1, b: config.bm25B });
  const retriever: Retriever =
    config.retriever === 'hybrid' ? new HybridRetriever(db, bm25) : bm25;
  const provider = options.provider ?? createProvider(config);

  const server = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 2 * 1024 * 1024,
  });

  // The widget is embedded on third-party sites, so the chat surface is
  // deliberately CORS-open (configurable) while admin routes sit behind a token.
  server.addHook('onRequest', async (request, reply) => {
    reply.header('access-control-allow-origin', config.corsOrigin);
    reply.header('access-control-allow-headers', 'content-type,authorization');
    reply.header('access-control-allow-methods', 'GET,POST,OPTIONS');
    if (request.method === 'OPTIONS') {
      reply.code(204).send();
    }
  });

  server.get('/health', async () => ({
    status: 'ok',
    demoMode: config.demoMode,
    provider: provider.name,
    retriever: retriever.name,
  }));

  const deps = { db, retriever, provider, config };
  await registerChatRoutes(server, deps);
  await registerAdminRoutes(server, deps);

  const publicDir = resolvePublicDir();
  if (publicDir) {
    await server.register(fastifyStatic, { root: publicDir, prefix: '/' });
  }

  const docsDir = resolveDocsDir();
  if (docsDir) {
    await server.register(fastifyStatic, {
      root: docsDir,
      prefix: '/demo/',
      decorateReply: false,
    });
  }

  return { server, db, retriever, provider, config };
}
