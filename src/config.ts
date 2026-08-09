import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Minimal .env loader — avoids a dependency for a 20-line job.
 * Real environment variables always win over the file.
 */
function loadDotEnv(file = '.env'): void {
  const path = resolve(process.cwd(), file);
  if (!existsSync(path)) return;
  for (const rawLine of readFileSync(path, 'utf8').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnv();

function str(key: string, fallback: string): string {
  const v = process.env[key];
  return v === undefined || v === '' ? fallback : v;
}

function num(key: string, fallback: number): number {
  const v = process.env[key];
  if (v === undefined || v === '') return fallback;
  const parsed = Number(v);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bool(key: string, fallback: boolean): boolean {
  const v = process.env[key];
  if (v === undefined || v === '') return fallback;
  return /^(1|true|yes|on)$/i.test(v.trim());
}

export interface AppConfig {
  demoMode: boolean;
  anthropicApiKey: string | undefined;
  anthropicModel: string;
  port: number;
  host: string;
  databasePath: string;
  seedOnBoot: boolean;
  retriever: 'bm25' | 'hybrid';
  topK: number;
  bm25K1: number;
  bm25B: number;
  chunkMaxTokens: number;
  chunkOverlapTokens: number;
  confidenceThreshold: number;
  negativeSentimentThreshold: number;
  bookingWebhookUrl: string | undefined;
  adminToken: string | undefined;
  corsOrigin: string;
}

export const config: AppConfig = {
  demoMode: bool('DEMO_MODE', true),
  anthropicApiKey: process.env['ANTHROPIC_API_KEY'] || undefined,
  anthropicModel: str('ANTHROPIC_MODEL', 'claude-sonnet-5'),
  port: num('PORT', 3000),
  host: str('HOST', '0.0.0.0'),
  databasePath: str('DATABASE_PATH', './data/concierge.db'),
  seedOnBoot: bool('SEED_ON_BOOT', true),
  retriever: str('RETRIEVER', 'bm25') === 'hybrid' ? 'hybrid' : 'bm25',
  topK: num('RETRIEVAL_TOP_K', 4),
  bm25K1: num('BM25_K1', 1.2),
  bm25B: num('BM25_B', 0.75),
  chunkMaxTokens: num('CHUNK_MAX_TOKENS', 180),
  chunkOverlapTokens: num('CHUNK_OVERLAP_TOKENS', 40),
  confidenceThreshold: num('CONFIDENCE_THRESHOLD', 0.35),
  negativeSentimentThreshold: num('NEGATIVE_SENTIMENT_THRESHOLD', -2),
  bookingWebhookUrl: process.env['BOOKING_WEBHOOK_URL'] || undefined,
  adminToken: process.env['ADMIN_TOKEN'] || undefined,
  corsOrigin: str('CORS_ORIGIN', '*'),
};

/** True when the real Anthropic path should be used. */
export function useLiveLLM(cfg: AppConfig = config): boolean {
  return !cfg.demoMode && Boolean(cfg.anthropicApiKey);
}
