import { afterEach, describe, expect, it } from 'vitest';
import { MockProvider } from '../src/llm/mock.js';
import { buildApp, type App } from '../src/server.js';
import { seedFixture } from './helpers.js';

let app: App | undefined;

async function start(overrides = {}): Promise<App> {
  const fixture = seedFixture(overrides);
  app = await buildApp({
    config: fixture.config,
    db: fixture.db,
    provider: new MockProvider(),
    logger: false,
  });
  return app;
}

afterEach(async () => {
  await app?.server.close();
  app?.db.close();
  app = undefined;
});

describe('HTTP API', () => {
  it('reports health with the active provider and retriever', async () => {
    const { server } = await start();
    const response = await server.inject({ method: 'GET', url: '/health' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'ok', demoMode: true, provider: 'mock' });
  });

  it('lists tenants with brand config but no knowledge content', async () => {
    const { server } = await start();
    const response = await server.inject({ method: 'GET', url: '/api/tenants' });

    const body = response.json();
    expect(response.statusCode).toBe(200);
    expect(body.tenants.map((t: { id: string }) => t.id).sort()).toEqual(['acme', 'rival']);
    expect(body.tenants[0]).toHaveProperty('brand');
    expect(JSON.stringify(body)).not.toContain('AED 2400');
  });

  it('returns 404 for an unknown tenant', async () => {
    const { server } = await start();
    const response = await server.inject({ method: 'GET', url: '/api/tenants/ghost' });
    expect(response.statusCode).toBe(404);
  });

  it('answers a chat message and returns citations', async () => {
    const { server } = await start();
    const response = await server.inject({
      method: 'POST',
      url: '/api/chat',
      payload: { tenantId: 'acme', message: 'How much is teeth whitening?' },
    });

    const body = response.json();
    expect(response.statusCode).toBe(200);
    expect(body.reply).toContain('AED 2400');
    expect(body.grounded).toBe(true);
    expect(body.citations.length).toBeGreaterThan(0);
    expect(body.conversationId).toBeTruthy();
  });

  it('continues a conversation when the id is supplied', async () => {
    const { server } = await start();
    const first = await server.inject({
      method: 'POST',
      url: '/api/chat',
      payload: { tenantId: 'acme', message: 'I want to book teeth whitening' },
    });
    const conversationId = first.json().conversationId;

    const second = await server.inject({
      method: 'POST',
      url: '/api/chat',
      payload: { tenantId: 'acme', conversationId, message: 'tomorrow at 3pm' },
    });

    expect(second.json().conversationId).toBe(conversationId);
    expect(second.json().booking.preferredTime).toBe('15:00');
  });

  it('validates the chat payload', async () => {
    const { server } = await start();

    expect((await server.inject({ method: 'POST', url: '/api/chat', payload: {} })).statusCode).toBe(400);
    expect(
      (await server.inject({ method: 'POST', url: '/api/chat', payload: { tenantId: 'acme', message: '  ' } }))
        .statusCode,
    ).toBe(400);
    expect(
      (await server.inject({
        method: 'POST',
        url: '/api/chat',
        payload: { tenantId: 'ghost', message: 'hi' },
      })).statusCode,
    ).toBe(404);
  });

  it('exposes the retrieval inspector with per-term scores', async () => {
    const { server } = await start();
    const response = await server.inject({
      method: 'GET',
      url: '/api/search?tenant=acme&q=teeth%20whitening&k=3',
    });

    const body = response.json();
    expect(response.statusCode).toBe(200);
    expect(body.results.length).toBeGreaterThan(0);
    expect(body.results[0].termScores).toHaveProperty('whiten');
    expect(body.grounded).toBe(true);
    expect(body.threshold).toBe(0.35);
  });

  it('keeps the search inspector inside the tenant boundary', async () => {
    const { server } = await start();
    const response = await server.inject({ method: 'GET', url: '/api/search?tenant=acme&q=oil%20change' });
    const body = response.json();
    expect(body.results.every((r: { text: string }) => !r.text.includes('oil change'))).toBe(true);
  });

  it('ingests a new document and makes it immediately retrievable', async () => {
    const { server } = await start();
    const ingest = await server.inject({
      method: 'POST',
      url: '/api/ingest',
      payload: {
        tenantId: 'acme',
        title: 'Parking',
        content: '# Parking\n\n## Validation\n\nTwo hours of parking are validated at reception.',
      },
    });

    expect(ingest.statusCode).toBe(201);
    expect(ingest.json().chunks).toBeGreaterThan(0);

    const chat = await server.inject({
      method: 'POST',
      url: '/api/chat',
      payload: { tenantId: 'acme', message: 'is parking validated?' },
    });
    expect(chat.json().reply).toContain('validated');
  });

  it('returns admin analytics for a tenant', async () => {
    const { server } = await start();
    await server.inject({
      method: 'POST',
      url: '/api/chat',
      payload: { tenantId: 'acme', message: 'How much is teeth whitening?' },
    });

    const response = await server.inject({ method: 'GET', url: '/api/admin/overview?tenant=acme' });
    const body = response.json();

    expect(response.statusCode).toBe(200);
    expect(body.analytics.conversations).toBe(1);
    expect(body.analytics).toHaveProperty('deflectionRate');
    expect(body).toHaveProperty('contentGaps');
  });

  it('requires a tenant parameter on admin routes', async () => {
    const { server } = await start();
    expect((await server.inject({ method: 'GET', url: '/api/admin/overview' })).statusCode).toBe(400);
    expect(
      (await server.inject({ method: 'GET', url: '/api/admin/overview?tenant=ghost' })).statusCode,
    ).toBe(404);
  });

  it('lists bookings, escalations and content gaps per tenant', async () => {
    const { server } = await start();
    await server.inject({
      method: 'POST',
      url: '/api/chat',
      payload: { tenantId: 'acme', message: 'Do you fix helicopters?' },
    });

    const escalations = await server.inject({ method: 'GET', url: '/api/admin/escalations?tenant=acme' });
    expect(escalations.json().escalations).toHaveLength(1);
    expect(escalations.json().escalations[0].transcript).toHaveLength(1);

    const gaps = await server.inject({ method: 'GET', url: '/api/admin/content-gaps?tenant=acme' });
    expect(gaps.json().contentGaps).toHaveLength(1);

    const otherTenant = await server.inject({ method: 'GET', url: '/api/admin/escalations?tenant=rival' });
    expect(otherTenant.json().escalations).toHaveLength(0);
  });

  it('protects admin and ingest routes when a token is configured', async () => {
    const { server } = await start({ adminToken: 'secret-token' });

    expect((await server.inject({ method: 'GET', url: '/api/admin/overview?tenant=acme' })).statusCode).toBe(401);
    expect(
      (await server.inject({
        method: 'POST',
        url: '/api/ingest',
        payload: { tenantId: 'acme', title: 'x', content: 'y' },
      })).statusCode,
    ).toBe(401);

    const authorised = await server.inject({
      method: 'GET',
      url: '/api/admin/overview?tenant=acme',
      headers: { authorization: 'Bearer secret-token' },
    });
    expect(authorised.statusCode).toBe(200);

    // The public chat surface stays open — the widget runs on third-party sites.
    const chat = await server.inject({
      method: 'POST',
      url: '/api/chat',
      payload: { tenantId: 'acme', message: 'hours?' },
    });
    expect(chat.statusCode).toBe(200);
  });

  it('serves the widget script with CORS headers for cross-site embedding', async () => {
    const { server } = await start();
    const response = await server.inject({ method: 'GET', url: '/widget.js' });

    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('attachShadow');
    expect(response.headers['access-control-allow-origin']).toBe('*');
  });
});
