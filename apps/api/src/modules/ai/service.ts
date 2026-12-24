import type { z } from 'zod';
import type { AiGenerateInput, AiProvider, AiProviderId, AiUsage } from '@gvs/shared';
import type { AppContext } from '../../context.js';
import { createProviderConfigStore } from './config-store.js';
import type { StoredProvider } from './config-store.js';
import {
  AiGenerationFailedError,
  AiLimitExceededError,
  AiNotConfiguredError,
  AiProviderError,
} from './errors.js';
import type { AiAttempt } from './errors.js';
import type { ProviderInternals, ProviderResult } from './providers/common.js';
import { DEFAULT_TIMEOUT_MS } from './providers/defaults.js';
import { AnthropicProvider } from './providers/anthropic.js';
import { GeminiProvider } from './providers/gemini.js';
import { OllamaProvider } from './providers/ollama.js';
import { OpenAiProvider } from './providers/openai.js';
import { countUsageToday, recordUnusable, recordUsage } from './usage.js';

export type AiContext = Pick<AppContext, 'db' | 'config' | 'logger' | 'safeFetch'>;

export type ProviderFactory = (cfg: StoredProvider) => AiProvider & {
  generate<T>(input: AiGenerateInput<T>): Promise<ProviderResult<T>>;
};

export interface AiServiceDeps {
  /** Replaces the real provider classes (tests). */
  providerFactory?: ProviderFactory;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

export interface GenerateParams<T> {
  system: string;
  prompt: string;
  /** The answer is ALWAYS re-validated with this schema. */
  schema: z.ZodType<T>;
  userId: string;
  signal?: AbortSignal;
  /** Optional generation_job row of the pipeline: it is completed instead of inserting a second row. */
  jobId?: string;
}

export interface GenerateResult<T> {
  data: T;
  provider: AiProviderId;
  model: string;
  tokens: number | null;
  tokensIn: number | null;
  tokensOut: number | null;
  /** Providers that were tried before this one (failures, limits). Safe to log. */
  attempts: AiAttempt[];
}

/** Requests being answered right now, per user and provider. Shared by all instances; the API is one process. */
const inFlight = new Map<string, number>();

export function createAiService(ctx: AiContext, deps: AiServiceDeps = {}) {
  const store = createProviderConfigStore(ctx.db, ctx.config.ENCRYPTION_KEY);
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const defaultFactory: ProviderFactory = (cfg): ProviderInternals => {
    const opts = {
      apiKey: cfg.apiKey,
      model: cfg.model,
      baseUrl: cfg.baseUrl,
      timeoutMs,
      safeFetch: ctx.safeFetch,
    };
    switch (cfg.provider) {
      case 'gemini':
        return new GeminiProvider(opts);
      case 'anthropic':
        return new AnthropicProvider(opts);
      case 'openai':
        return new OpenAiProvider(opts);
      case 'ollama':
        return new OllamaProvider(opts);
    }
  };
  const factory = deps.providerFactory ?? defaultFactory;

  /** A provider is usable when it is enabled and has a key (Ollama needs no key). */
  const usable = (p: StoredProvider) => p.enabled && (p.provider === 'ollama' || p.apiKey !== null);

  async function candidates(): Promise<StoredProvider[]> {
    return (await store.list()).filter(usable);
  }

  const service = {
    store,

    /** Enabled providers in fallback order (lowest priority number first). */
    async availableProviders(): Promise<AiProviderId[]> {
      return (await candidates()).map((c) => c.provider);
    },

    /** Builds a provider for the admin "test connection" button (works for disabled providers too). */
    async providerFor(id: AiProviderId): Promise<AiProvider> {
      return factory(await store.get(id));
    },

    async usage(userId: string): Promise<AiUsage> {
      const byProvider = await countUsageToday(ctx.db, userId, now());
      const active = await candidates();
      const limits = active.map((a) => a.dailyLimitPerUser);
      // Capacity of the fallback chain: unlimited if any active provider is unlimited, else the sum.
      const limit =
        active.length === 0 || limits.some((l) => l === null)
          ? null
          : limits.reduce<number>((a, b) => a + (b ?? 0), 0);
      return {
        today: Object.values(byProvider).reduce((a, b) => a + b, 0),
        limit,
        byProvider,
      };
    },

    /**
     * Generates structured output with the first enabled provider (lowest priority number), falling back to the
     * next one on failure or rate limit. Providers whose per-user daily limit is used up are skipped.
     */
    async generate<T>(params: GenerateParams<T>): Promise<GenerateResult<T>> {
      const chain = await candidates();
      if (chain.length === 0) throw new AiNotConfiguredError();
      const attempts: AiAttempt[] = [];
      let lastMessage = 'No AI provider could answer.';

      for (const cfg of chain) {
        // Reserve first, count afterwards: requests sent at the same moment see each other and cannot all pass.
        const slot = `${params.userId}:${cfg.provider}`;
        const running = (inFlight.get(slot) ?? 0) + 1;
        inFlight.set(slot, running);
        const release = () => {
          const left = (inFlight.get(slot) ?? 1) - 1;
          if (left > 0) inFlight.set(slot, left);
          else inFlight.delete(slot);
        };
        try {
          const used = (await countUsageToday(ctx.db, params.userId, now()))[cfg.provider] ?? 0;
          if (cfg.dailyLimitPerUser !== null && used + running > cfg.dailyLimitPerUser) {
            attempts.push({ provider: cfg.provider, outcome: 'limit' });
            continue;
          }
          let provider: AiProvider & { generate: ProviderFactoryGenerate };
          try {
            provider = factory(cfg) as typeof provider;
          } catch (err) {
            const e =
              err instanceof AiProviderError
                ? err
                : new AiProviderError(cfg.provider, 'bad_request', 'Provider is misconfigured.');
            attempts.push({ provider: cfg.provider, outcome: e.kind });
            lastMessage = e.message;
            continue;
          }
          for (let retry = 0; retry < 2; retry++) {
            try {
              const res = await provider.generate({
                system: params.system,
                prompt: params.prompt,
                schema: params.schema,
                signal: params.signal,
              });
              const usage = (res as ProviderResult<T>).usage;
              await recordUsage(ctx.db, {
                userId: params.userId,
                jobId: params.jobId,
                provider: cfg.provider,
                model: res.model,
                tokensIn: usage?.input ?? null,
                tokensOut: usage?.output ?? null,
                now: now(),
              });
              return {
                data: res.data,
                provider: cfg.provider,
                model: res.model,
                tokens: res.tokens ?? null,
                tokensIn: usage?.input ?? null,
                tokensOut: usage?.output ?? null,
                attempts,
              };
            } catch (err) {
              const e =
                err instanceof AiProviderError
                  ? err
                  : new AiProviderError(cfg.provider, 'unavailable', `${cfg.provider} failed.`);
              lastMessage = e.message;
              if (e.kind === 'aborted' || params.signal?.aborted) {
                attempts.push({ provider: cfg.provider, outcome: 'aborted' });
                throw new AiGenerationFailedError(attempts, 'The request was cancelled.');
              }
              // One short retry for a transient outage, then fall back to the next provider.
              if (e.kind === 'unavailable' && retry === 0) {
                await sleep(500 + Math.floor(Math.random() * 500));
                continue;
              }
              // Only the kind is logged: never the message of a failing request body, never a key.
              ctx.logger.warn({ provider: cfg.provider, kind: e.kind }, 'ai provider failed');
              if (e.kind === 'invalid_output')
                await recordUnusable(ctx.db, {
                  userId: params.userId,
                  provider: cfg.provider,
                  model: cfg.model,
                  now: now(),
                });
              attempts.push({ provider: cfg.provider, outcome: e.kind });
              break;
            }
          }
        } finally {
          release();
        }
      }
      if (attempts.length > 0 && attempts.every((a) => a.outcome === 'limit'))
        throw new AiLimitExceededError(attempts);
      throw new AiGenerationFailedError(attempts, lastMessage);
    },
  };
  return service;
}

type ProviderFactoryGenerate = <T>(input: AiGenerateInput<T>) => Promise<ProviderResult<T>>;
export type AiService = ReturnType<typeof createAiService>;
