import type { AiGenerateInput, AiProviderId, AiTestResult } from '@gvs/shared';
import { AiProviderError } from '../errors.js';
import { PROVIDER_HOSTS } from './defaults.js';
import { generateValidated, mapError, toJsonSchema, withTimeout } from './common.js';
import type {
  ProviderInternals,
  ProviderOptions,
  ProviderResult,
  RawCompletion,
} from './common.js';
import { createSdkFetch } from './sdk-fetch.js';

/** The part of the `openai` SDK that we use (also what tests mock). */
export interface OpenAiClientLike {
  responses: {
    create(
      body: Record<string, unknown>,
      options?: { signal?: AbortSignal },
    ): Promise<{
      model?: string;
      output_text?: string;
      status?: string;
      usage?: { input_tokens?: number; output_tokens?: number };
    }>;
  };
  models: { retrieve(model: string, options?: { signal?: AbortSignal }): Promise<unknown> };
}

export class OpenAiProvider implements ProviderInternals {
  readonly id: AiProviderId = 'openai';
  readonly model: string;
  private client: OpenAiClientLike | undefined;

  constructor(
    private readonly opts: ProviderOptions,
    client?: OpenAiClientLike,
  ) {
    this.model = opts.model;
    this.client = client;
  }

  private async getClient(): Promise<OpenAiClientLike> {
    if (this.client) return this.client;
    if (!this.opts.apiKey)
      throw new AiProviderError('openai', 'auth', 'No API key is stored for openai.');
    const { default: OpenAI } = await import('openai');
    this.client = new OpenAI({
      apiKey: this.opts.apiKey,
      maxRetries: 0,
      timeout: this.opts.timeoutMs,
      fetch: createSdkFetch(this.opts.safeFetch, {
        allowedHosts: PROVIDER_HOSTS.openai,
        timeoutMs: this.opts.timeoutMs,
      }),
    }) as unknown as OpenAiClientLike;
    return this.client;
  }

  async generate<T>(input: AiGenerateInput<T>): Promise<ProviderResult<T>> {
    const timer = withTimeout(this.opts.timeoutMs, input.signal);
    try {
      const client = await this.getClient();
      const jsonSchema = toJsonSchema(input.schema);
      return await generateValidated(
        'openai',
        async (req): Promise<RawCompletion> => {
          const res = await client.responses.create(
            {
              model: this.model,
              instructions: req.system,
              input: req.prompt,
              // Not strict: strict mode would force every optional field to be required. Zod re-validates anyway.
              text: {
                format: {
                  type: 'json_schema',
                  name: 'result',
                  schema: req.jsonSchema,
                  strict: false,
                },
              },
            },
            { signal: req.signal },
          );
          return {
            text: res.output_text ?? '',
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
      throw mapError('openai', err, [this.opts.apiKey]);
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
        message: mapError('openai', err, [this.opts.apiKey]).message,
        latencyMs: null,
      };
    } finally {
      timer.done();
    }
  }
}
