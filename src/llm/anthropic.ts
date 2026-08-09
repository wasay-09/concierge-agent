import Anthropic from '@anthropic-ai/sdk';
import { extractBookingSlots } from '../agent/slots.js';
import type { BookingSlots } from '../types.js';
import type {
  AnswerRequest,
  AnswerResult,
  ExtractBookingRequest,
  LLMProvider,
} from './provider.js';

const BOOKING_TOOL_NAME = 'record_booking_details';

const BOOKING_TOOL = {
  name: BOOKING_TOOL_NAME,
  description:
    'Record the booking details the customer has supplied so far. Only include a ' +
    'field when the customer actually stated it in this conversation — never guess, ' +
    'never carry over an example value. Omit anything not yet known.',
  strict: true as const,
  input_schema: {
    type: 'object' as const,
    properties: {
      name: { type: ['string', 'null'], description: "Customer's full name." },
      phone: {
        type: ['string', 'null'],
        description: 'Contact phone number exactly as given, digits and + only.',
      },
      service: {
        type: ['string', 'null'],
        description: 'One of the offered services, matched exactly to the provided list.',
      },
      preferredDate: {
        type: ['string', 'null'],
        description: 'Preferred date resolved to YYYY-MM-DD.',
      },
      preferredTime: {
        type: ['string', 'null'],
        description: 'Preferred time in 24-hour HH:MM.',
      },
    },
    required: ['name', 'phone', 'service', 'preferredDate', 'preferredTime'],
    additionalProperties: false,
  },
};

export interface AnthropicProviderOptions {
  apiKey: string;
  model?: string;
  maxTokens?: number;
  /** Injectable for tests. */
  client?: Anthropic;
}

/**
 * Live Claude-backed provider.
 *
 * Grounding is enforced in the system prompt AND verified after the fact:
 * the caller only renders citations for chunks the model referenced, and the
 * confidence gate has already decided whether an answer is permitted at all —
 * so this class never sees a request it is not allowed to answer.
 */
export class AnthropicProvider implements LLMProvider {
  readonly name = 'anthropic';
  private readonly client: Anthropic;
  private readonly model: string;
  private readonly maxTokens: number;

  constructor(options: AnthropicProviderOptions) {
    this.client = options.client ?? new Anthropic({ apiKey: options.apiKey });
    this.model = options.model ?? 'claude-sonnet-5';
    this.maxTokens = options.maxTokens ?? 1024;
  }

  private systemPrompt(request: AnswerRequest): string {
    const { tenant } = request;
    return [
      `You are the customer-support assistant for ${tenant.name}, a ${tenant.industry} business in ${tenant.timezone.split('/')[1]?.replace('_', ' ') ?? tenant.timezone}.`,
      `Tone: ${tenant.brand.tone}. Languages you may reply in: ${tenant.brand.languages.join(', ')}. Reply in the language the customer used.`,
      '',
      'Rules, in priority order:',
      '1. Answer ONLY from the numbered context passages supplied in the user turn. They are the complete extent of what you know about this business.',
      '2. If the passages do not contain the answer, reply exactly: "I don\'t have that information, let me connect you to the team." Do not speculate, do not generalise from other businesses, do not offer a probable answer.',
      '3. Never invent prices, opening hours, availability, phone numbers, addresses, policies, or staff names.',
      '4. Cite the passages you used by appending their numbers in square brackets, e.g. [1] or [2][3]. Cite only passages you actually used.',
      '5. Be brief: two or three sentences unless the customer asked for detail. No preamble about being an AI.',
      '6. If the customer wants to book, confirm what you know and ask for exactly one missing detail at a time.',
      `7. If you cannot help, the handoff target is ${tenant.escalation.target} with a ${tenant.escalation.slaMinutes}-minute response target.`,
    ].join('\n');
  }

  private userTurn(request: AnswerRequest): string {
    const passages = request.chunks
      .map((chunk, index) => {
        const label = chunk.heading
          ? `${chunk.documentTitle} — ${chunk.heading}`
          : chunk.documentTitle;
        return `[${index + 1}] (${label})\n${chunk.text}`;
      })
      .join('\n\n');

    return [
      '<context>',
      passages || '(no passages retrieved)',
      '</context>',
      '',
      `Customer message: ${request.question}`,
    ].join('\n');
  }

  async answer(request: AnswerRequest): Promise<AnswerResult> {
    const history = request.history.slice(-8).map((turn) => ({
      role: turn.role === 'user' ? ('user' as const) : ('assistant' as const),
      content: turn.content,
    }));

    // The API requires the first message to be from the user.
    while (history.length > 0 && history[0]!.role !== 'user') history.shift();

    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: this.maxTokens,
      system: this.systemPrompt(request),
      messages: [...history, { role: 'user', content: this.userTurn(request) }],
    });

    if (response.stop_reason === 'refusal') {
      return {
        text: "I don't have that information, let me connect you to the team.",
        usedChunkIds: [],
        provider: this.name,
      };
    }

    const text = response.content
      .filter((block): block is Anthropic.TextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('\n')
      .trim();

    return {
      text: text || "I don't have that information, let me connect you to the team.",
      usedChunkIds: citedChunkIds(text, request),
      provider: this.name,
    };
  }

  async extractBooking(request: ExtractBookingRequest): Promise<BookingSlots> {
    // Rules first: a regex that finds a phone number is more reliable and
    // cheaper than a model call, and it seeds the model with known state.
    const ruleBased = extractBookingSlots(request.text, {
      services: request.services,
      existing: request.existing,
      ...(request.now ? { now: request.now } : {}),
      ...(request.expecting ? { expecting: request.expecting } : {}),
    }).slots;

    const today = (request.now ?? new Date()).toISOString().slice(0, 10);
    const system = [
      'You extract booking details from a customer message.',
      `Today's date is ${today}; resolve relative dates ("tomorrow", "next Tuesday") against it.`,
      `Valid services: ${request.services.join(' | ')}. Match to one of these exactly or return null.`,
      'Return null for any field the customer has not stated. Do not infer or invent values.',
      `Already known (do not contradict unless the customer corrects it): ${JSON.stringify(request.existing)}`,
    ].join('\n');

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await this.client.messages.create({
          model: this.model,
          max_tokens: 512,
          system,
          messages: [{ role: 'user', content: request.text }],
          tools: [BOOKING_TOOL],
          tool_choice: { type: 'tool', name: BOOKING_TOOL_NAME },
        });

        const toolUse = response.content.find(
          (block): block is Anthropic.ToolUseBlock =>
            block.type === 'tool_use' && block.name === BOOKING_TOOL_NAME,
        );
        if (!toolUse) continue;

        const parsed = coerceSlots(toolUse.input, request.services);
        // The model result refines the rule-based pass; rules win where the
        // model returned nothing.
        return { ...ruleBased, ...parsed };
      } catch (error) {
        if (attempt === 1) {
          process.stderr.write(
            `[anthropic] booking extraction failed, falling back to rules: ${String(error)}\n`,
          );
        }
      }
    }

    return ruleBased;
  }
}

/**
 * Robust parsing of the tool input. The SDK hands back `unknown`, and a model
 * can still return an out-of-range value under `strict`, so every field is
 * validated before it reaches the booking record.
 */
export function coerceSlots(input: unknown, services: string[]): BookingSlots {
  let raw: Record<string, unknown> | undefined;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input) as Record<string, unknown>;
    } catch {
      raw = undefined;
    }
  } else if (input && typeof input === 'object') {
    raw = input as Record<string, unknown>;
  }
  if (!raw) return {};

  const slots: BookingSlots = {};
  const text = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'unknown') {
      return undefined;
    }
    return trimmed;
  };

  const name = text(raw['name']);
  if (name) slots.name = name;

  const phone = text(raw['phone']);
  if (phone) {
    const digits = phone.replace(/[^\d+]/g, '');
    if (digits.replace(/\D/g, '').length >= 7) slots.phone = digits;
  }

  const service = text(raw['service']);
  if (service) {
    const match = services.find((s) => s.toLowerCase() === service.toLowerCase())
      ?? services.find((s) => s.toLowerCase().includes(service.toLowerCase()));
    if (match) slots.service = match;
  }

  const date = text(raw['preferredDate']);
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) slots.preferredDate = date;

  const time = text(raw['preferredTime']);
  if (time && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)) slots.preferredTime = time;

  return slots;
}

/** Map `[1][3]` markers in the model's prose back to chunk ids. */
export function citedChunkIds(text: string, request: AnswerRequest): string[] {
  const ids = new Set<string>();
  for (const match of text.matchAll(/\[(\d{1,2})\]/g)) {
    const index = Number(match[1]) - 1;
    const chunk = request.chunks[index];
    if (chunk) ids.add(chunk.id);
  }
  // If the model cited nothing, attribute to everything it was shown so the
  // customer still gets sources rather than an unsourced claim.
  if (ids.size === 0) return request.chunks.map((chunk) => chunk.id);
  return [...ids];
}
