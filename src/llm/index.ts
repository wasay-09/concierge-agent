import { config, useLiveLLM, type AppConfig } from '../config.js';
import { AnthropicProvider } from './anthropic.js';
import { MockProvider } from './mock.js';
import type { LLMProvider } from './provider.js';

export { AnthropicProvider } from './anthropic.js';
export { MockProvider } from './mock.js';
export type {
  AnswerRequest,
  AnswerResult,
  ExtractBookingRequest,
  LLMProvider,
} from './provider.js';

/**
 * Provider selection. Demo mode (the default) never touches the network, so a
 * fresh clone with no `.env` at all is fully functional.
 */
export function createProvider(cfg: AppConfig = config): LLMProvider {
  if (useLiveLLM(cfg) && cfg.anthropicApiKey) {
    return new AnthropicProvider({
      apiKey: cfg.anthropicApiKey,
      model: cfg.anthropicModel,
    });
  }
  return new MockProvider();
}
