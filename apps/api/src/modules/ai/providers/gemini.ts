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

/** The part of @google/genai that we use (also what tests mock). */
export interface GeminiClientLike {
  models: {
    generateContent(args: {
      model: string;
      contents: string;
      config?: Record<string, unknown>;
    }): Promise<{
      text?: string;
      modelVersion?: string;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        thoughtsTokenCount?: number;
      };
    }>;
    get(args: { model: string }): Promise<unknown>;
  };
}

export class GeminiProvider implements ProviderInternals {
  readonly id: AiProviderId = 'gemini';
  readonly model: string;
  private client: GeminiClientLike | undefined;

  constructor(
    private readonly opts: ProviderOptions,
    client?: GeminiClientLike,
  ) {
    this.model = opts.model;
    this.client = client;
  }

  private async getClient(): Promise<GeminiClientLike> {
    if (this.client) return this.client;
    if (!this.opts.apiKey)
      throw new AiProviderError('gemini', 'auth', 'No API key is stored for gemini.');
    const { GoogleGenAI } = await import('@google/genai'); // lazy: only loaded when Gemini is used
    this.client = new GoogleGenAI({
      apiKey: this.opts.apiKey,
      httpOptions: {
        // SDK retries are off: the registry owns retries and fallback.
        retryOptions: { attempts: 1 },
        timeout: this.opts.timeoutMs,
        fetch: createSdkFetch(this.opts.safeFetch, {
          allowedHosts: PROVIDER_HOSTS.gemini,
          timeoutMs: this.opts.timeoutMs,
        }),
      },
    }) as unknown as GeminiClientLike;
    return this.client;
  }

  async generate<T>(input: AiGenerateInput<T>): Promise<ProviderResult<T>> {
    const timer = withTimeout(this.opts.timeoutMs, input.signal);
    try {
      const client = await this.getClient();
      const jsonSchema = toJsonSchema(input.schema);
      return await generateValidated(
        'gemini',
        async (req): Promise<RawCompletion> => {
          const res = await client.models.generateContent({
            model: this.model,
            contents: req.prompt,
            config: {
              systemInstruction: req.system,
              responseMimeType: 'application/json',
              responseJsonSchema: req.jsonSchema,
              temperature: 0.2,
              abortSignal: req.signal,
            },
          });
          const u = res.usageMetadata;
          return {
            text: res.text ?? '',
            // Google may re-route deprecated ids: report the model that really answered (RESEARCH §A1).
            model: res.modelVersion ?? this.model,
            input: u?.promptTokenCount ?? null,
            output:
              u?.candidatesTokenCount === undefined && u?.thoughtsTokenCount === undefined
                ? null
                : (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0),
          };
        },
        input,
        jsonSchema,
        timer.signal,
      );
    } catch (err) {
      throw mapError('gemini', err, [this.opts.apiKey]);
    } finally {
      timer.done();
    }
  }

  async testConnection(): Promise<AiTestResult> {
    const started = Date.now();
    const timer = withTimeout(this.opts.timeoutMs);
    try {
      await (await this.getClient()).models.get({ model: this.model });
      return {
        ok: true,
        message: `Connected. Model ${this.model} is available.`,
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      return {
        ok: false,
        message: mapError('gemini', err, [this.opts.apiKey]).message,
        latencyMs: null,
      };
    } finally {
      timer.done();
    }
  }
}
