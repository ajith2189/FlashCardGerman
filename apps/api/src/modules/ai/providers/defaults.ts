import type { AiProviderId } from '@gvs/shared';

/** Defaults only: model ids change often and are editable in Settings (RESEARCH §A5, ADR-013). */
export const DEFAULT_MODELS: Record<AiProviderId, string> = {
  gemini: 'gemini-3.1-flash-lite',
  anthropic: 'claude-haiku-5-5',
  openai: 'gpt-6-luna',
  ollama: 'llama3.1',
};

/** Order of the fallback chain until the admin changes it: Gemini first (ADR-013). */
export const DEFAULT_PRIORITY: Record<AiProviderId, number> = {
  gemini: 10,
  anthropic: 20,
  openai: 30,
  ollama: 40,
};

export const GEMINI_FREE_TIER_NOTICE =
  'Gemini free tier: Google may use the content you submit (the words and sentences you generate cards for) to improve its products. Use a paid key if that is not acceptable.';

export const PROVIDER_NOTICES: Record<AiProviderId, string | null> = {
  gemini: GEMINI_FREE_TIER_NOTICE,
  anthropic: null,
  openai: null,
  ollama:
    'Ollama runs on your own machine or network. Keep it off the public internet: it has no authentication.',
};

/** Hosts the SDK clients may reach through safeFetch. Ollama's host comes from its (admin-set) base URL. */
export const PROVIDER_HOSTS: Record<Exclude<AiProviderId, 'ollama'>, string[]> = {
  gemini: ['generativelanguage.googleapis.com'],
  anthropic: ['api.anthropic.com'],
  openai: ['api.openai.com'],
};

export const DEFAULT_OLLAMA_URL = 'http://localhost:11434';
export const DEFAULT_TIMEOUT_MS = 30_000;
