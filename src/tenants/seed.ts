import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DB } from '../db/index.js';
import { ingestDocument } from '../rag/ingest.js';
import { listTenants, upsertTenant } from '../store.js';
import type { TenantConfig } from '../types.js';

/** `<repo>/seed/tenants` — resolved relative to this module so it works from
 *  both `src/` (tsx/strip-types) and `dist/`. */
export function defaultSeedDir(): string {
  const fromModule = fileURLToPath(new URL('../../seed/tenants', import.meta.url));
  if (existsSync(fromModule)) return fromModule;
  return join(process.cwd(), 'seed', 'tenants');
}

export interface SeedSummary {
  tenants: { id: string; name: string; documents: number; chunks: number }[];
}

function titleFromFilename(filename: string): string {
  return filename
    .replace(/\.(md|markdown|txt|html?)$/i, '')
    .replace(/^\d+[-_]/, '')
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Load every tenant folder under `seedDir`. A tenant folder is a
 * `tenant.json` plus any number of markdown/text/HTML knowledge documents.
 * Re-running is safe: tenants are upserted and documents replaced by title.
 */
export function seedTenants(db: DB, seedDir = defaultSeedDir()): SeedSummary {
  const summary: SeedSummary = { tenants: [] };
  if (!existsSync(seedDir)) return summary;

  for (const entry of readdirSync(seedDir).sort()) {
    const dir = join(seedDir, entry);
    if (!statSync(dir).isDirectory()) continue;

    const configPath = join(dir, 'tenant.json');
    if (!existsSync(configPath)) continue;

    const tenant = JSON.parse(readFileSync(configPath, 'utf8')) as TenantConfig;
    upsertTenant(db, tenant);

    let documents = 0;
    let chunks = 0;
    for (const file of readdirSync(dir).sort()) {
      if (!/\.(md|markdown|txt|html?)$/i.test(file)) continue;
      const content = readFileSync(join(dir, file), 'utf8');
      const result = ingestDocument(db, {
        tenantId: tenant.id,
        title: titleFromFilename(file),
        source: `seed/${entry}/${file}`,
        content,
      });
      documents++;
      chunks += result.chunks;
    }

    summary.tenants.push({ id: tenant.id, name: tenant.name, documents, chunks });
  }

  return summary;
}

/** Seed only when the database has no tenants yet. */
export function seedIfEmpty(db: DB, seedDir = defaultSeedDir()): SeedSummary | undefined {
  if (listTenants(db).length > 0) return undefined;
  return seedTenants(db, seedDir);
}
