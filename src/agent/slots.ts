import type { BookingSlots } from '../types.js';

/** Order in which the agent asks for missing booking details. */
export const BOOKING_SLOT_ORDER: (keyof BookingSlots)[] = [
  'service',
  'preferredDate',
  'preferredTime',
  'name',
  'phone',
];

export interface SlotIssue {
  slot: keyof BookingSlots;
  message: string;
}

export interface SlotExtraction {
  slots: BookingSlots;
  issues: SlotIssue[];
}

export interface ExtractOptions {
  services: string[];
  now?: Date;
  existing?: BookingSlots;
  /**
   * The slot the agent just asked for. A bare reply ("Aisha Rahman") is only
   * read as a name when the agent actually asked for one — otherwise
   * "afternoon works" gets filed as the customer's name.
   */
  expecting?: keyof BookingSlots;
}

// --------------------------------------------------------------------------
// Phone
// --------------------------------------------------------------------------

export interface PhoneValidation {
  valid: boolean;
  normalized?: string;
  message?: string;
}

/**
 * E.164-ish validation. Accepts international (+971 50 123 4567) and local
 * (055 123 4567, (415) 555-0100) formats; normalises to digits with an
 * optional leading '+'.
 */
export function validatePhone(raw: string): PhoneValidation {
  const trimmed = raw.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');

  if (digits.length === 0) {
    return { valid: false, message: 'That does not look like a phone number.' };
  }
  if (digits.length < 7) {
    return { valid: false, message: 'That number looks too short — could you double-check it?' };
  }
  if (digits.length > 15) {
    return { valid: false, message: 'That number looks too long — could you double-check it?' };
  }
  return { valid: true, normalized: `${hasPlus ? '+' : ''}${digits}` };
}

/** A well-formed number we are happy to accept outright. */
const PHONE_PATTERN = /(\+?\d[\d\s\-().]{5,}\d)/;

/**
 * A number offered *as* a phone number — either because the customer said so
 * ("my number is 12345") or because we just asked for one. Matching this and
 * failing validation is what produces a "could you double-check it?" reply
 * instead of silently ignoring the answer.
 */
const PHONE_INTENT = /\b(number|phone|mobile|cell|whatsapp|call me|reach me|contact me)\b/i;
const LOOSE_NUMBER = /(\+?[\d][\d\s\-().]{2,})/;

// --------------------------------------------------------------------------
// Name
// --------------------------------------------------------------------------

// Matched case-insensitively — people type "my name is aisha" as often as
// "My name is Aisha" — with the captured value filtered against the
// stopword lists below rather than relying on capitalisation.
const NAME_PATTERNS: RegExp[] = [
  /\b(?:my name is|the name is|name is|my name's|the name's|this is|i am|i'm|it's)\s+([\p{L}'’-]+(?:\s+[\p{L}'’-]+){0,2})/iu,
  /\bname\s*[:\-]\s*([\p{L}'’-]+(?:\s+[\p{L}'’-]+){0,2})/iu,
  /\b(?:booking for|appointment for|under the name)\s+([\p{L}'’-]+(?:\s+[\p{L}'’-]+){0,2})/iu,
];

const NAME_STOPWORDS = new Set([
  'looking', 'interested', 'wondering', 'trying', 'here', 'calling', 'writing',
  'available', 'free', 'happy', 'sorry', 'not', 'sure', 'ok', 'okay', 'fine',
  'a', 'an', 'the', 'still', 'just', 'also', 'really', 'very', 'yes', 'no',
  'yeah', 'nope', 'thanks', 'thank', 'please', 'maybe', 'perhaps', 'any',
  'next', 'this', 'last', 'today', 'tomorrow', 'tonight', 'morning',
  'afternoon', 'evening', 'noon', 'midday', 'anytime', 'whenever', 'soon',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
  'september', 'october', 'november', 'december', 'am', 'pm', 'early', 'late',
  'both', 'either', 'works', 'work', 'good', 'great', 'perfect', 'cool',
  'for', 'my', 'your', 'our', 'about', 'regarding', 'with', 'from', 'at',
  'on', 'in', 'to', 'and', 'but', 'so', 'if', 'when', 'what', 'how', 'why',
  'trying', 'hoping', 'hoping', 'wanting', 'needing', 'asking', 'enquiring',
]);

/** Words that make a phrase a time/date answer rather than a name. */
const NON_NAME_TOKENS = new Set([
  'today', 'tomorrow', 'tonight', 'morning', 'afternoon', 'evening', 'noon',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'next', 'week', 'works', 'work', 'please', 'ok', 'okay', 'fine', 'yes', 'no',
  'am', 'pm', 'anytime', 'whenever', 'sure',
]);

export function extractName(text: string, options: { allowBare?: boolean } = {}): string | undefined {
  for (const pattern of NAME_PATTERNS) {
    const match = pattern.exec(text);
    const candidate = match?.[1]?.trim();
    if (!candidate) continue;
    const tokens = candidate.split(/\s+/).map((token) => token.toLowerCase());
    if (NAME_STOPWORDS.has(tokens[0]!)) continue;
    if (tokens.some((token) => NON_NAME_TOKENS.has(token))) continue;
    // Trim trailing filler: "this is Aisha calling about" → "Aisha".
    const clean: string[] = [];
    for (const [index, token] of tokens.entries()) {
      if (index > 0 && NAME_STOPWORDS.has(token)) break;
      clean.push(candidate.split(/\s+/)[index]!);
    }
    if (clean.length === 0) continue;
    return titleCase(clean.join(' '));
  }

  // Bare reply to "what's your name?" — one to three word-like tokens only,
  // and only when a name is what we asked for.
  if (!options.allowBare) return undefined;
  const bare = text.trim().replace(/[.!]$/, '');
  if (!/^[\p{L}'’-]+(?:\s+[\p{L}'’-]+){0,2}$/u.test(bare)) return undefined;
  const tokens = bare.split(/\s+/).map((token) => token.toLowerCase());
  if (tokens.some((token) => NON_NAME_TOKENS.has(token))) return undefined;
  if (NAME_STOPWORDS.has(tokens[0]!)) return undefined;
  if (bare.length < 2 || /\d/.test(bare)) return undefined;
  return titleCase(bare);
}

function titleCase(value: string): string {
  return value
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

// --------------------------------------------------------------------------
// Service
// --------------------------------------------------------------------------

export function extractService(text: string, services: string[]): string | undefined {
  const lower = text.toLowerCase();
  let best: { service: string; score: number } | undefined;

  for (const service of services) {
    const serviceLower = service.toLowerCase();
    let score = 0;
    if (lower.includes(serviceLower)) {
      score = 100 + serviceLower.length;
    } else {
      const tokens = serviceLower.split(/[^a-z0-9]+/).filter((t) => t.length > 3);
      const hit = tokens.filter((token) => lower.includes(token)).length;
      if (hit > 0 && tokens.length > 0) score = (hit / tokens.length) * 10 + hit;
    }
    if (score > 0 && (!best || score > best.score)) best = { service, score };
  }

  return best?.service;
}

// --------------------------------------------------------------------------
// Date / time
// --------------------------------------------------------------------------

const WEEKDAYS = [
  'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday',
];

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august',
  'september', 'october', 'november', 'december',
];

function toIsoDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

/** Parse a natural-language date into ISO `YYYY-MM-DD`, relative to `now`. */
export function extractDate(text: string, now: Date = new Date()): string | undefined {
  const lower = text.toLowerCase();
  const base = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(lower);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;

  if (/\btoday\b/.test(lower)) return toIsoDate(base);
  if (/\btomorrow\b/.test(lower)) return toIsoDate(addDays(base, 1));
  if (/\bday after tomorrow\b/.test(lower)) return toIsoDate(addDays(base, 2));

  const inDays = /\bin\s+(\d{1,2})\s+days?\b/.exec(lower);
  if (inDays) return toIsoDate(addDays(base, Number(inDays[1])));

  const weekdayMatch = new RegExp(`\\b(next\\s+|this\\s+)?(${WEEKDAYS.join('|')})\\b`).exec(lower);
  if (weekdayMatch) {
    const target = WEEKDAYS.indexOf(weekdayMatch[2]!);
    const current = base.getUTCDay();
    let delta = (target - current + 7) % 7;
    if (delta === 0) delta = 7; // "on Monday" said on a Monday means next Monday
    if (weekdayMatch[1]?.trim() === 'next' && delta < 7) delta += 7;
    return toIsoDate(addDays(base, delta));
  }

  const dayMonth = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTHS.join('|')})\\b`).exec(lower);
  if (dayMonth) {
    return resolveMonthDay(base, MONTHS.indexOf(dayMonth[2]!), Number(dayMonth[1]));
  }

  const monthDay = new RegExp(`\\b(${MONTHS.join('|')})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`).exec(lower);
  if (monthDay) {
    return resolveMonthDay(base, MONTHS.indexOf(monthDay[1]!), Number(monthDay[2]));
  }

  const numeric = /\b(\d{1,2})[/](\d{1,2})(?:[/](\d{2,4}))?\b/.exec(lower);
  if (numeric) {
    const day = Number(numeric[1]);
    const month = Number(numeric[2]) - 1;
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      const year = numeric[3]
        ? Number(numeric[3].length === 2 ? `20${numeric[3]}` : numeric[3])
        : base.getUTCFullYear();
      const candidate = new Date(Date.UTC(year, month, day));
      if (!numeric[3] && candidate.getTime() < base.getTime()) {
        return toIsoDate(new Date(Date.UTC(year + 1, month, day)));
      }
      return toIsoDate(candidate);
    }
  }

  return undefined;
}

function resolveMonthDay(base: Date, monthIndex: number, day: number): string | undefined {
  if (monthIndex < 0 || day < 1 || day > 31) return undefined;
  const candidate = new Date(Date.UTC(base.getUTCFullYear(), monthIndex, day));
  if (candidate.getTime() < base.getTime()) {
    return toIsoDate(new Date(Date.UTC(base.getUTCFullYear() + 1, monthIndex, day)));
  }
  return toIsoDate(candidate);
}

/** Parse a time expression into 24-hour `HH:MM`. */
export function extractTime(text: string): string | undefined {
  const lower = text.toLowerCase();

  const explicit = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/.exec(lower);
  if (explicit) {
    let hour = Number(explicit[1]);
    const minute = explicit[2] ? Number(explicit[2]) : 0;
    if (hour < 1 || hour > 12 || minute > 59) return undefined;
    if (explicit[3] === 'pm' && hour !== 12) hour += 12;
    if (explicit[3] === 'am' && hour === 12) hour = 0;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  }

  const twentyFour = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(lower);
  if (twentyFour) {
    return `${String(Number(twentyFour[1])).padStart(2, '0')}:${twentyFour[2]}`;
  }

  if (/\b(first thing|early morning)\b/.test(lower)) return '09:00';
  if (/\bmorning\b/.test(lower)) return '10:00';
  if (/\b(noon|midday|lunchtime)\b/.test(lower)) return '12:00';
  if (/\bafternoon\b/.test(lower)) return '15:00';
  if (/\b(evening|after work|after 5|tonight)\b/.test(lower)) return '18:00';

  const oclock = /\b(\d{1,2})\s*o'?clock\b/.exec(lower);
  if (oclock) {
    const hour = Number(oclock[1]);
    if (hour >= 1 && hour <= 12) {
      // Business hours assumption: 1–7 o'clock means the afternoon.
      const resolved = hour >= 1 && hour <= 7 ? hour + 12 : hour;
      return `${String(resolved).padStart(2, '0')}:00`;
    }
  }

  return undefined;
}

// --------------------------------------------------------------------------
// Orchestration
// --------------------------------------------------------------------------

export function extractBookingSlots(text: string, options: ExtractOptions): SlotExtraction {
  const slots: BookingSlots = { ...(options.existing ?? {}) };
  const issues: SlotIssue[] = [];

  let phoneMatch = PHONE_PATTERN.exec(text);
  if (!phoneMatch && (options.expecting === 'phone' || PHONE_INTENT.test(text))) {
    phoneMatch = LOOSE_NUMBER.exec(text);
  }
  if (phoneMatch) {
    const validation = validatePhone(phoneMatch[1]!);
    if (validation.valid) slots.phone = validation.normalized;
    else issues.push({ slot: 'phone', message: validation.message! });
  }

  // Strip the phone number before name detection so "0501234567" is never a name.
  const withoutPhone = phoneMatch ? text.replace(phoneMatch[1]!, ' ') : text;

  const name = extractName(withoutPhone, { allowBare: options.expecting === 'name' });
  if (name) slots.name = name;

  const service = extractService(text, options.services);
  if (service) slots.service = service;

  const date = extractDate(text, options.now ?? new Date());
  if (date) slots.preferredDate = date;

  const time = extractTime(text);
  if (time) slots.preferredTime = time;

  return { slots, issues };
}

export function missingSlots(slots: BookingSlots): (keyof BookingSlots)[] {
  return BOOKING_SLOT_ORDER.filter((slot) => {
    const value = slots[slot];
    return value === undefined || value === null || value === '';
  });
}

export function isBookingComplete(slots: BookingSlots): boolean {
  return missingSlots(slots).length === 0;
}
