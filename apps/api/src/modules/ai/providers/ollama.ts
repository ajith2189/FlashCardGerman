import type { AiGenerateInput, AiProviderId, AiTestResult } from '@gvs/shared';
import { AiProviderError } from '../errors.js';
import { DEFAULT_OLLAMA_URL } from './defaults.js';
import { generateValidated, mapError, toJsonSchema, withTimeout } from './common.js';
import type {
  ProviderInternals,
  ProviderOptions,
  ProviderResult,
  RawCompletion,
} from './common.js';

interface OllamaChatResponse {
  model?: string;
  message?: { content?: string };
  prompt_eval_count?: number;
  eval_count?: number;
}

/**
 * Ollama over plain HTTP(S) through safeFetch. This is the ONLY provider that may use plain http and a private
 * network address (a local server, ADR-013); the host is the one in the admin-set base URL, nothing else.
 */
export class OllamaProvider implements ProviderInternals {
  readonly id: AiProviderId = 'ollama';
  readonly model: string;
  private readonly base: URL;

  constructor(private readonly opts: ProviderOptions) {
    this.model = opts.model;
    const base = new URL(opts.baseUrl || DEFAULT_OLLAMA_URL);
    if ((base.protocol !== 'http:' && base.protocol !== 'https:') || base.username || base.password)
      throw new AiProviderError(
        'ollama',
        'bad_request',
        'The Ollama base URL must be http(s) without credentials.',
      );
    this.base = base;
  }

  private url(path: string) {
    return new URL(path, this.base.toString().replace(/\/?$/, '/')).toString();
  }

  private request(path: string, method: 'GET' | 'POST', body: unknown, signal: AbortSignal) {
    return this.opts.safeFetch(this.url(path), {
      allowedHosts: [this.base.hostname.replace(/^\[|\]$/g, '')],
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      timeoutMs: this.opts.timeoutMs,
      maxBytes: 4 * 1024 * 1024,
      allowedContentTypes: ['application/json'],
      allowHttp: true,
      allowPrivateNetwork: true,
      signal,
    });
  }

  async generate<T>(input: AiGenerateInput<T>): Promise<ProviderResult<T>> {
    const timer = withTimeout(this.opts.timeoutMs, input.signal);
    try {
      const jsonSchema = toJsonSchema(input.schema);
      return await generateValidated(
        'ollama',
        async (req): Promise<RawCompletion> => {
          const res = await this.request(
            'api/chat',
            'POST',
            {
              model: this.model,
              stream: false,
              format: req.jsonSchema,
              options: { temperature: 0.2 },
              messages: [
                { role: 'system', content: req.system },
                // Ollama advises repeating the schema in the prompt as well.
                {
                  role: 'user',
                  content: `${req.prompt}\n\nReply with JSON matching this JSON Schema:\n${JSON.stringify(req.jsonSchema)}`,
                },
              ],
            },
            req.signal,
          );
          if (res.status >= 400)
            throw Object.assign(new Error('ollama error'), { status: res.status });
          const body = res.json<OllamaChatResponse>();
          return {
            text: body.message?.content ?? '',
            model: body.model ?? this.model,
            input: body.prompt_eval_count ?? null,
            output: body.eval_count ?? null,
          };
        },
        input,
        jsonSchema,
        timer.signal,
      );
    } catch (err) {
      throw mapError('ollama', err, [this.opts.apiKey]);
    } finally {
      timer.done();
    }
  }

  async testConnection(): Promise<AiTestResult> {
    const started = Date.now();
    const timer = withTimeout(this.opts.timeoutMs);
    try {
      const res = await this.request('api/tags', 'GET', undefined, timer.signal);
      if (res.status >= 400) throw Object.assign(new Error('ollama error'), { status: res.status });
      const names = (res.json<{ models?: { name?: string; model?: string }[] }>().models ?? []).map(
        (m) => m.name ?? m.model ?? '',
      );
      const found = names.some((n) => n === this.model || n.startsWith(`${this.model}:`));
      return found
        ? {
            ok: true,
            message: `Connected. Model ${this.model} is available.`,
            latencyMs: Date.now() - started,
          }
        : {
            ok: false,
            message: `Connected, but model ${this.model} is not installed on the server. Run "ollama pull ${this.model}".`,
            latencyMs: Date.now() - started,
          };
    } catch (err) {
      return { ok: false, message: mapError('ollama', err, []).message, latencyMs: null };
    } finally {
      timer.done();
    }
  }
}
