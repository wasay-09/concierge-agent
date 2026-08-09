import type { TenantConfig } from '../types.js';

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

export interface OpenState {
  open: boolean;
  /** Human-readable next opening, e.g. "Monday at 09:00". */
  nextOpen?: string;
  today?: { open: string; close: string };
}

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':');
  return Number(h) * 60 + Number(m ?? 0);
}

/**
 * Business-hours check in the tenant's own timezone.
 *
 * Uses `Intl` rather than hand-rolled offsets so DST is handled correctly —
 * relevant for US tenants and irrelevant for Gulf ones, which is exactly why
 * it must not be hard-coded either way.
 */
export function checkOpen(tenant: TenantConfig, now: Date = new Date()): OpenState {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tenant.timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(now);
  const weekday = parts.find((p) => p.type === 'weekday')?.value.toLowerCase().slice(0, 3) ?? 'mon';
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const nowMinutes = hour * 60 + minute;

  const todayIndex = DAY_KEYS.indexOf(weekday as (typeof DAY_KEYS)[number]);
  const today = tenant.hours[weekday];

  if (today && nowMinutes >= minutesOf(today.open) && nowMinutes < minutesOf(today.close)) {
    return { open: true, today };
  }

  for (let offset = 0; offset < 8; offset++) {
    const index = (todayIndex + offset) % 7;
    const key = DAY_KEYS[index]!;
    const slot = tenant.hours[key];
    if (!slot) continue;
    if (offset === 0 && nowMinutes >= minutesOf(slot.open)) continue;
    const label = offset === 0 ? 'today' : offset === 1 ? 'tomorrow' : dayName(key);
    return { open: false, nextOpen: `${label} at ${slot.open}`, ...(today ? { today } : {}) };
  }

  return { open: false, ...(today ? { today } : {}) };
}

function dayName(key: string): string {
  const names: Record<string, string> = {
    sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday',
    thu: 'Thursday', fri: 'Friday', sat: 'Saturday',
  };
  return names[key] ?? key;
}

export function formatHours(tenant: TenantConfig): string {
  return DAY_KEYS
    .map((key) => {
      const slot = tenant.hours[key];
      return `${dayName(key)}: ${slot ? `${slot.open}–${slot.close}` : 'closed'}`;
    })
    .join(', ');
}
