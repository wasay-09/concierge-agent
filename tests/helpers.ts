import { config as baseConfig, type AppConfig } from '../src/config.js';
import { openDatabase, type DB } from '../src/db/index.js';
import { ingestDocument } from '../src/rag/ingest.js';
import { Bm25Retriever } from '../src/rag/retriever.js';
import { upsertTenant } from '../src/store.js';
import type { TenantConfig } from '../src/types.js';

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    ...baseConfig,
    demoMode: true,
    databasePath: ':memory:',
    seedOnBoot: false,
    topK: 4,
    confidenceThreshold: 0.35,
    negativeSentimentThreshold: -2,
    adminToken: undefined,
    bookingWebhookUrl: undefined,
    ...overrides,
  };
}

export function makeTenant(overrides: Partial<TenantConfig> = {}): TenantConfig {
  return {
    id: 'acme',
    name: 'Acme Clinic',
    industry: 'clinic',
    timezone: 'Asia/Dubai',
    locale: 'en-AE',
    brand: {
      primaryColor: '#111111',
      accentColor: '#eeeeee',
      bubbleIcon: '💬',
      greeting: 'Hello!',
      tone: 'warm',
      languages: ['English'],
      suggestedQuestions: [],
    },
    hours: {
      sun: { open: '09:00', close: '18:00' },
      mon: { open: '09:00', close: '18:00' },
      tue: { open: '09:00', close: '18:00' },
      wed: { open: '09:00', close: '18:00' },
      thu: { open: '09:00', close: '18:00' },
      sat: { open: '10:00', close: '16:00' },
    },
    escalation: { channel: 'email', target: 'team@acme.test', slaMinutes: 15 },
    services: ['Teeth whitening', 'Consultation', 'Dental implant'],
    ...overrides,
  };
}

export interface Fixture {
  db: DB;
  retriever: Bm25Retriever;
  config: AppConfig;
}

/** Two tenants with deliberately non-overlapping knowledge — the basis of the
 *  tenant-isolation tests. */
export function seedFixture(overrides: Partial<AppConfig> = {}): Fixture {
  const db = openDatabase(':memory:');

  const acme = makeTenant();
  const rival = makeTenant({
    id: 'rival',
    name: 'Rival Motors',
    industry: 'garage',
    services: ['Oil change', 'Tyre replacement'],
    escalation: { channel: 'email', target: 'team@rival.test', slaMinutes: 30 },
  });

  upsertTenant(db, acme);
  upsertTenant(db, rival);

  ingestDocument(db, {
    tenantId: 'acme',
    title: 'Pricing',
    source: 'test',
    content: [
      '# Acme Clinic Pricing',
      '',
      '## Whitening',
      '',
      'In-clinic teeth whitening costs AED 2400 for a single session.',
      '',
      'Take-home whitening trays cost AED 1600 and include two weeks of gel.',
      '',
      '## Implants',
      '',
      'A single dental implant costs AED 9500 including the crown.',
    ].join('\n'),
  });

  ingestDocument(db, {
    tenantId: 'acme',
    title: 'Hours',
    source: 'test',
    content: [
      '# Acme Clinic Hours',
      '',
      '## Opening hours',
      '',
      'The clinic is open Sunday to Thursday from 09:00 to 18:00 and Saturday from 10:00 to 16:00.',
    ].join('\n'),
  });

  ingestDocument(db, {
    tenantId: 'rival',
    title: 'Servicing',
    source: 'test',
    content: [
      '# Rival Motors Servicing',
      '',
      '## Oil change',
      '',
      'A full synthetic oil change costs AED 350 and takes 45 minutes.',
      '',
      'Tyre replacement starts at AED 400 per tyre for 17 inch wheels.',
    ].join('\n'),
  });

  return {
    db,
    retriever: new Bm25Retriever(db),
    config: testConfig(overrides),
  };
}
