import type { DB } from '../db/index.js';
import { logEvent } from '../store.js';
import type { BookingRecord, TenantConfig } from '../types.js';

export interface WebhookOutcome {
  delivered: boolean;
  delivery: string;
}

/**
 * Fire the booking webhook.
 *
 * In demo mode (or when no URL is configured) the payload is written to the
 * `events` table instead of being POSTed, so the whole booking path is
 * exercisable — and inspectable in the admin view — with no external service.
 */
export async function fireBookingWebhook(
  db: DB,
  tenant: TenantConfig,
  booking: BookingRecord,
  options: { url?: string; demoMode: boolean; fetchImpl?: typeof fetch },
): Promise<WebhookOutcome> {
  const payload = {
    event: 'booking.created',
    tenantId: tenant.id,
    tenantName: tenant.name,
    booking,
    escalationTarget: tenant.escalation.target,
    createdAt: new Date().toISOString(),
  };

  const url = booking && (tenant.bookingWebhookUrl ?? options.url);

  if (!url || options.demoMode) {
    const delivery = url ? 'logged (demo mode)' : 'logged (no webhook configured)';
    logEvent(db, tenant.id, 'booking.created', payload, delivery);
    return { delivered: false, delivery };
  }

  try {
    const doFetch = options.fetchImpl ?? fetch;
    const response = await doFetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
    const delivery = `POST ${url} → ${response.status}`;
    logEvent(db, tenant.id, 'booking.created', payload, delivery);
    return { delivered: response.ok, delivery };
  } catch (error) {
    const delivery = `POST ${url} → failed: ${String(error)}`;
    logEvent(db, tenant.id, 'booking.created', payload, delivery);
    return { delivered: false, delivery };
  }
}
