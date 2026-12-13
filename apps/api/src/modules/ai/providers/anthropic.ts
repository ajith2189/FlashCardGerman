import type { AiGenerateInput, AiProviderId, AiTestResult } from '@gvs/shared';
import { AiProviderError } from '../errors.js';
import { PROVIDER_HOSTS } from './defaults.js';
import {
  generateValidated,
  mapError,
  simplifySchema,
  toJsonSchema,
  withTimeout,
} from './common.js';
import type {
  ProviderInternals,
  ProviderOptions,
  ProviderResult,
  RawCompletion,
} from './common.js';
import { createSdkFetch } from './sdk-fetch.js';

/** The part of @anthropic-ai/sdk that we use (also what tests mock). */
export interface AnthropicClientLike {
  messages: {
    create(
      body: Record<string, unknown>,
      options?: { signal?: AbortSignal },
    ): Promise<{
      model?: string;
      stop_reason?: string | null;
      content: { type: string; text?: string }[];
      usage?: { input_tokens?: number; output_tokens?: number };
    }>;
  };
  models: { retrieve(model: string, options?: { signal?: AbortSignal }): Promise<unknown> };
}

export class AnthropicProvider implements ProviderInternals {
  readonly id: AiProviderId = 'anthropic';
  readonly model: string;
  private client: AnthropicClientLike | undefined;

  constructor(
    private readonly opts: ProviderOptions,
    client?: AnthropicClientLike,
  ) {
    this.model = opts.model;
    this.client = client;
  }

  private async getClient(): Promise<AnthropicClientLike> {
    if (this.client) return this.client;
    if (!this.opts.apiKey)
      throw new AiProviderError('anthropic', 'auth', 'No API key is stored for anthropic.');
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    this.client = new Anthropic({
      apiKey: this.opts.apiKey,
      maxRetries: 0,
      timeout: this.opts.timeoutMs,
      fetch: createSdkFetch(this.opts.safeFetch, {
        allowedHosts: PROVIDER_HOSTS.anthropic,
        timeoutMs: this.opts.timeoutMs,
      }),
    }) as unknown as AnthropicClientLike;
    return this.client;
  }

  async generate<T>(input: AiGenerateInput<T>): Promise<ProviderResult<T>> {
    const timer = withTimeout(this.opts.timeoutMs, input.signal);
    try {
      const client = await this.getClient();
      const jsonSchema = simplifySchema(toJsonSchema(input.schema)) as Record<string, unknown>;
      return await generateValidated(
        'anthropic',
        async (req): Promise<RawCompletion> => {
          const res = await client.messages.create(
            {
              model: this.model,
              max_tokens: 4096,
              system: req.system,
              messages: [{ role: 'user', content: req.prompt }],
              output_config: { format: { type: 'json_schema', schema: req.jsonSchema } },
            },
            { signal: req.signal },
          );
          if (res.stop_reason === 'refusal')
            throw new AiProviderError(
              'anthropic',
              'invalid_output',
              'The model refused to answer.',
            );
          const text = res.content.find((b) => b.type === 'text')?.text ?? '';
          return {
            text,
            model: res.model ?? this.model,
            input: res.usage?.input_tokens ?? null,
            output: res.usage?.output_tokens ?? null,
          };
        },
        input,
        jsonSchema,
        timer.signal,
      );
    } catch (err) {
      throw mapError('anthropic', err, [this.opts.apiKey]);
    } finally {
      timer.done();
    }
  }

  async testConnection(): Promise<AiTestResult> {
    const started = Date.now();
    const timer = withTimeout(this.opts.timeoutMs);
    try {
      await (await this.getClient()).models.retrieve(this.model, { signal: timer.signal });
      return {
        ok: true,
        message: `Connected. Model ${this.model} is available.`,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      return {
        ok: false,
        message: mapError('anthropic', err, [this.opts.apiKey]).message,
        latencyMs: null,
      };
    } finally {
      timer.done();
    }
  }
}
