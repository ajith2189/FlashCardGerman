import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AiProviderError, redactSecrets } from '../../src/modules/ai/errors.js';
import { AnthropicProvider } from '../../src/modules/ai/providers/anthropic.js';
import type { AnthropicClientLike } from '../../src/modules/ai/providers/anthropic.js';
import {
  generateValidated,
  mapError,
  parseJsonText,
  simplifySchema,
  toJsonSchema,
} from '../../src/modules/ai/providers/common.js';
import { GeminiProvider } from '../../src/modules/ai/providers/gemini.js';
import type { GeminiClientLike } from '../../src/modules/ai/providers/gemini.js';
import { OllamaProvider } from '../../src/modules/ai/providers/ollama.js';
import { OpenAiProvider } from '../../src/modules/ai/providers/openai.js';
import type { OpenAiClientLike } from '../../src/modules/ai/providers/openai.js';
import { cardSchema, fakeSafeFetch, fixture, TEST_KEY } from './helpers.js';

const base = (safeFetch = fakeSafeFetch(() => ({}))) => ({
  apiKey: TEST_KEY,
  model: 'test-model',
  timeoutMs: 5000,
  safeFetch,
});
const input = { system: 'sys', prompt: 'Give me a card for "Brot".', schema: cardSchema };

describe('structured output validation (shared by every provider)', () => {
  const sig = new AbortController().signal;
  const call = (texts: string[]) => {
    const seen: string[] = [];
    return {
      seen,
      fn: async (req: { prompt: string }) => {
        seen.push(req.prompt);
        return { text: texts.shift() ?? '', model: 'm', input: 10, output: 5 };
      },
    };
  };

  it('returns validated data and sums token usage', async () => {
    const c = call(['{"german":"Brot","english":"bread"}']);
    const r = await generateValidated('x', c.fn, input, {}, sig);
    expect(r.data).toEqual({ german: 'Brot', english: 'bread' });
    expect(r.tokens).toBe(15);
  });

  it('accepts JSON in a markdown fence', () => {
    expect(parseJsonText('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it('makes exactly one repair call for invalid output and then succeeds', async () => {
    const c = call(['{"german":"Brot","english":5}', '{"german":"Brot","english":"bread"}']);
    const r = await generateValidated('x', c.fn, input, {}, sig);
    expect(r.data.english).toBe('bread');
    expect(c.seen).toHaveLength(2);
    expect(c.seen[1]).toContain('english');
    expect(r.tokens).toBe(30);
  });

  it('rejects output that stays invalid after the repair retry (never trusted)', async () => {
    const c = call(['{"german":1}', 'not json at all', 'would be a third call']);
    await expect(generateValidated('x', c.fn, input, {}, sig)).rejects.toMatchObject({
      kind: 'invalid_output',
    });
    expect(c.seen).toHaveLength(2);
  });

  it('turns a Zod schema into JSON Schema and simplifies it for Anthropic', () => {
    const schema = z.object({ n: z.number().min(1).max(5), tags: z.array(z.string()).max(3) });
    const js = toJsonSchema(schema);
    expect(js.type).toBe('object');
    expect(js.$schema).toBeUndefined();
    const simple = simplifySchema(js) as {
      properties: Record<string, Record<string, unknown>>;
      additionalProperties: boolean;
    };
    expect(simple.properties.n).not.toHaveProperty('maximum');
    expect(simple.properties.tags).not.toHaveProperty('maxItems');
    expect(simple.additionalProperties).toBe(false);
  });
});

describe('error mapping and redaction', () => {
  it('classifies statuses and never leaks the key', () => {
    const rate = mapError(
      'gemini',
      Object.assign(new Error(`quota key=${TEST_KEY}`), { status: 429 }),
      [TEST_KEY],
    );
    expect(rate.kind).toBe('rate_limit');
    const auth = mapError('gemini', Object.assign(new Error('x'), { status: 401 }), [TEST_KEY]);
    expect(auth.kind).toBe('auth');
    const bad = mapError(
      'gemini',
      Object.assign(new Error(`bad model, key ${TEST_KEY}`), { status: 400 }),
      [TEST_KEY],
    );
    expect(bad.kind).toBe('bad_request');
    expect(bad.message).not.toContain(TEST_KEY);
    expect(mapError('x', Object.assign(new Error('x'), { status: 503 }), []).kind).toBe(
      'unavailable',
    );
    expect(
      mapError('x', Object.assign(new Error('x'), { name: 'APIConnectionTimeoutError' }), []).kind,
    ).toBe('timeout');
    expect(mapError('x', new Error('ECONNRESET'), []).kind).toBe('unavailable');
  });

  it('redacts keys by value and by pattern', () => {
    const msg = redactSecrets(
      `fail AIzaSyABCDEFGHIJKLMNOPQRSTUV sk-abcdefghijklmnop Bearer abcdefgh12345 url?key=xyz123&a=1 ${TEST_KEY}`,
      [TEST_KEY],
    );
    expect(msg).not.toMatch(/AIza|sk-abc|abcdefgh12345|xyz123|test-secret-key/);
    expect(msg).toContain('a=1');
  });
});

describe('Gemini provider', () => {
  const answer = (text: string) => ({
    text,
    modelVersion: 'gemini-x-002',
    usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, thoughtsTokenCount: 2 },
  });

  it('asks for JSON with the schema, reports the model that answered and counts tokens', async () => {
    let args: Record<string, unknown> | undefined;
    const client: GeminiClientLike = {
      models: {
        generateContent: async (a) => {
          args = a as unknown as Record<string, unknown>;
          return answer('{"german":"das Brot","english":"bread","article":"das"}');
        },
        get: async () => ({}),
      },
    };
    const r = await new GeminiProvider(base(), client).generate(input);
    expect(r.data).toEqual({ german: 'das Brot', english: 'bread', article: 'das' });
    expect(r.model).toBe('gemini-x-002');
    expect(r.tokens).toBe(16);
    const cfg = (args as { config: Record<string, unknown> }).config;
    expect(cfg.responseMimeType).toBe('application/json');
    expect(cfg.responseJsonSchema).toMatchObject({ type: 'object' });
  });

  it('throws on invalid output and the error message has no key', async () => {
    const client: GeminiClientLike = {
      models: { generateContent: async () => answer('{"nope":true}'), get: async () => ({}) },
    };
    const err = await new GeminiProvider(base(), client).generate(input).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiProviderError);
    expect((err as AiProviderError).kind).toBe('invalid_output');
    expect((err as Error).message).not.toContain(TEST_KEY);
  });

  it('times out and honours an abort signal', async () => {
    const hang: GeminiClientLike = {
      models: {
        generateContent: (a) =>
          new Promise((_res, rej) => {
            const s = (a.config as { abortSignal: AbortSignal }).abortSignal;
            s.addEventListener('abort', () =>
              rej(Object.assign(new Error('aborted'), { name: 'AbortError' })),
            );
          }),
        get: async () => ({}),
      },
    };
    const slow = new GeminiProvider({ ...base(), timeoutMs: 30 }, hang);
    await expect(slow.generate(input)).rejects.toMatchObject({ kind: 'timeout' });
    const ctl = new AbortController();
    const p = new GeminiProvider(base(), hang).generate({ ...input, signal: ctl.signal });
    ctl.abort();
    await expect(p).rejects.toBeInstanceOf(AiProviderError);
  });

  it('test connection returns a safe message', async () => {
    const bad: GeminiClientLike = {
      models: {
        generateContent: async () => answer('{}'),
        get: async () => {
          throw Object.assign(new Error(`API key not valid ${TEST_KEY}`), { status: 400 });
        },
      },
    };
    const res = await new GeminiProvider(base(), bad).testConnection();
    expect(res.ok).toBe(false);
    expect(res.message).not.toContain(TEST_KEY);
  });

  it('works through the real SDK on top of safeFetch (recorded fixtures, allowlisted host)', async () => {
    const sf = fakeSafeFetch((c) =>
      c.url.includes(':generateContent')
        ? { json: fixture('gemini-generate.json') }
        : { json: fixture('gemini-model.json') },
    );
    const provider = new GeminiProvider({ ...base(sf), model: 'gemini-3.1-flash-lite' });
    const r = await provider.generate(input);
    expect(r.data).toEqual({ german: 'das Brot', english: 'bread', article: 'das' });
    expect(r.model).toBe('gemini-3.1-flash-lite-002');
    expect(r.usage).toEqual({ input: 42, output: 23 });
    const call = sf.calls[0]!;
    expect(new URL(call.url).host).toBe('generativelanguage.googleapis.com');
    expect(call.opts.allowedHosts).toEqual(['generativelanguage.googleapis.com']);
    expect(JSON.parse(call.opts.body as string).generationConfig.responseMimeType).toBe(
      'application/json',
    );
    expect((await provider.testConnection()).ok).toBe(true);
  });

  it('classifies a recorded 429 from the real SDK as rate_limit and redacts the key in the message', async () => {
    const sf = fakeSafeFetch(() => ({ status: 429, json: fixture('gemini-error-429.json') }));
    const err = await new GeminiProvider(base(sf)).generate(input).catch((e: unknown) => e);
    expect((err as AiProviderError).kind).toBe('rate_limit');
    expect((err as Error).message).not.toMatch(/AIza|test-secret/);
  });
});

describe('Anthropic provider', () => {
  it('requests a JSON-schema output format and validates the answer', async () => {
    let body: Record<string, unknown> | undefined;
    const client: AnthropicClientLike = {
      messages: {
        create: async (b) => {
          body = b;
          return {
            model: 'claude-haiku-5-5',
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: '{"german":"Brot","english":"bread"}' }],
            usage: { input_tokens: 7, output_tokens: 3 },
          };
        },
      },
      models: { retrieve: async () => ({}) },
    };
    const r = await new AnthropicProvider(base(), client).generate(input);
    expect(r.tokens).toBe(10);
    const fmt = (
      body as {
        output_config: { format: { type: string; schema: { additionalProperties: boolean } } };
      }
    ).output_config.format;
    expect(fmt.type).toBe('json_schema');
    expect(fmt.schema.additionalProperties).toBe(false);
  });

  it('treats a refusal as an error', async () => {
    const client: AnthropicClientLike = {
      messages: { create: async () => ({ stop_reason: 'refusal', content: [] }) },
      models: { retrieve: async () => ({}) },
    };
    await expect(new AnthropicProvider(base(), client).generate(input)).rejects.toMatchObject({
      kind: 'invalid_output',
    });
  });

  it('works through the real SDK on top of safeFetch; a 401 is an auth error', async () => {
    const sf = fakeSafeFetch((c) =>
      c.url.endsWith('/v1/messages')
        ? { json: fixture('anthropic-message.json') }
        : { json: fixture('anthropic-model.json') },
    );
    const p = new AnthropicProvider({ ...base(sf), model: 'claude-haiku-5-5' });
    const r = await p.generate(input);
    expect(r.data.german).toBe('das Brot');
    expect(r.tokens).toBe(70);
    expect(sf.calls[0]!.opts.allowedHosts).toEqual(['api.anthropic.com']);
    expect(sf.calls[0]!.opts.headers?.authorization).toBe(`Bearer ${TEST_KEY}`); // sent to the provider only
    expect(sf.calls[0]!.opts.headers).not.toHaveProperty('user-agent');
    expect((await p.testConnection()).ok).toBe(true);
    const denied = fakeSafeFetch(() => ({
      status: 401,
      json: fixture('anthropic-error-401.json'),
    }));
    const err = await new AnthropicProvider(base(denied)).generate(input).catch((e: unknown) => e);
    expect((err as AiProviderError).kind).toBe('auth');
    expect((await new AnthropicProvider(base(denied)).testConnection()).message).not.toContain(
      TEST_KEY,
    );
  });
});

describe('OpenAI provider', () => {
  it('uses the Responses API with a json_schema format', async () => {
    let body: Record<string, unknown> | undefined;
    const client: OpenAiClientLike = {
      responses: {
        create: async (b) => {
          body = b;
          return {
            model: 'gpt-6-luna',
            output_text: '{"german":"Brot","english":"bread"}',
            usage: { input_tokens: 4, output_tokens: 2 },
          };
        },
      },
      models: { retrieve: async () => ({}) },
    };
    const r = await new OpenAiProvider(base(), client).generate(input);
    expect(r.tokens).toBe(6);
    expect((body as { text: { format: { type: string } } }).text.format.type).toBe('json_schema');
  });

  it('works through the real SDK on top of safeFetch', async () => {
    const sf = fakeSafeFetch((c) =>
      c.url.endsWith('/v1/responses')
        ? { json: fixture('openai-response.json') }
        : { json: fixture('openai-model.json') },
    );
    const p = new OpenAiProvider({ ...base(sf), model: 'gpt-6-luna' });
    const r = await p.generate(input);
    expect(r.data.english).toBe('bread');
    expect(r.model).toBe('gpt-6-luna-2026-11-01');
    expect(r.tokens).toBe(42);
    expect(sf.calls[0]!.opts.allowedHosts).toEqual(['api.openai.com']);
    expect((await p.testConnection()).ok).toBe(true);
  });
});

describe('Ollama provider', () => {
  it('uses /api/chat with the schema as format, allows http + private network for its own host only', async () => {
    const sf = fakeSafeFetch(() => ({ json: fixture('ollama-chat.json') }));
    const p = new OllamaProvider({
      ...base(sf),
      apiKey: null,
      model: 'llama3.1',
      baseUrl: 'http://192.168.1.20:11434',
    });
    const r = await p.generate(input);
    expect(r.data.english).toBe('bread');
    expect(r.tokens).toBe(34);
    const call = sf.calls[0]!;
    expect(call.url).toBe('http://192.168.1.20:11434/api/chat');
    expect(call.opts).toMatchObject({
      allowHttp: true,
      allowPrivateNetwork: true,
      allowedHosts: ['192.168.1.20'],
    });
    const body = JSON.parse(call.opts.body as string);
    expect(body.stream).toBe(false);
    expect(body.format.type).toBe('object');
  });

  it('test connection checks that the model is installed', async () => {
    const sf = fakeSafeFetch(() => ({ json: fixture('ollama-tags.json') }));
    const ok = await new OllamaProvider({
      ...base(sf),
      apiKey: null,
      model: 'llama3.1',
    }).testConnection();
    expect(ok.ok).toBe(true);
    const missing = await new OllamaProvider({
      ...base(sf),
      apiKey: null,
      model: 'mistral',
    }).testConnection();
    expect(missing.ok).toBe(false);
    expect(missing.message).toContain('ollama pull mistral');
  });

  it('rejects base URLs with credentials or other schemes', () => {
    expect(() => new OllamaProvider({ ...base(), apiKey: null, baseUrl: 'ftp://x' })).toThrow();
    expect(
      () => new OllamaProvider({ ...base(), apiKey: null, baseUrl: 'http://u:p@x:1' }),
    ).toThrow();
  });
});
