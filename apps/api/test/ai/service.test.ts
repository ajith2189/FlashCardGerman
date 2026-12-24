import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import type { AiGenerateInput, AiProviderId } from '@gvs/shared';
import { generationJob, providerConfig } from '../../src/db/schema.js';
import {
  AiGenerationFailedError,
  AiLimitExceededError,
  AiNotConfiguredError,
  AiProviderError,
} from '../../src/modules/ai/errors.js';
import { createAiService } from '../../src/modules/ai/service.js';
import type { ProviderFactory } from '../../src/modules/ai/service.js';
import type { ProviderResult } from '../../src/modules/ai/providers/common.js';
import { makeApp } from '../lexicon/app.js';
import { cardSchema, fakeSafeFetch, TEST_KEY } from './helpers.js';

const t = makeApp();
afterAll(() => t.close());

type Behaviour = (input: AiGenerateInput<unknown>) => Promise<unknown>;
const ok =
  (german = 'Brot'): Behaviour =>
  async () => ({ german, english: 'bread' });

/** Provider factory with scripted behaviour per provider id; records the order of calls. */
function scripted(script: Partial<Record<AiProviderId, Behaviour>>) {
  const calls: AiProviderId[] = [];
  const factory: ProviderFactory = (cfg) => ({
    id: cfg.provider,
    model: cfg.model,
    async generate<T>(input: AiGenerateInput<T>): Promise<ProviderResult<T>> {
      calls.push(cfg.provider);
      const data = await (script[cfg.provider] ?? ok())(input as AiGenerateInput<unknown>);
      const parsed = input.schema.safeParse(data);
      if (!parsed.success) throw new AiProviderError(cfg.provider, 'invalid_output', 'invalid');
      return {
        data: parsed.data,
        model: `${cfg.model}-served`,
        tokens: 30,
        usage: { input: 20, output: 10 },
      };
    },
    async testConnection() {
      return { ok: true, message: 'ok', latencyMs: 1 };
    },
  });
  return { factory, calls };
}

const make = (script: Partial<Record<AiProviderId, Behaviour>>, now?: () => Date) => {
  const s = scripted(script);
  const service = createAiService(t.ctx, {
    providerFactory: s.factory,
    sleep: async () => {},
    now,
  });
  return { ...s, service };
};

async function enable(
  service: ReturnType<typeof createAiService>,
  provider: AiProviderId,
  extra: { priority?: number; dailyLimitPerUser?: number | null } = {},
) {
  await service.store.update(provider, {
    enabled: true,
    ...(provider === 'ollama' ? {} : { apiKey: TEST_KEY }),
    ...extra,
  });
}

const params = (userId: string) => ({
  system: 'sys',
  prompt: 'p',
  schema: cardSchema,
  userId,
});

beforeEach(async () => {
  await t.db.execute(sql`delete from provider_config`);
  await t.db.execute(sql`delete from generation_job`);
});

describe('provider registry and fallback', () => {
  it('fails clearly when nothing is configured', async () => {
    const { service } = make({});
    const { id } = await t.createUser();
    await expect(service.generate(params(id))).rejects.toBeInstanceOf(AiNotConfiguredError);
    expect(await service.availableProviders()).toEqual([]);
  });

  it('uses the enabled provider with the lowest priority and records usage', async () => {
    const { service, calls } = make({});
    await enable(service, 'anthropic', { priority: 5 });
    await enable(service, 'gemini', { priority: 10 });
    const { id } = await t.createUser();
    const r = await service.generate(params(id));
    expect(calls).toEqual(['anthropic']);
    expect(r).toMatchObject({
      provider: 'anthropic',
      tokens: 30,
      tokensIn: 20,
      tokensOut: 10,
      attempts: [],
    });
    expect(r.model).toContain('-served');
    const [row] = await t.db.select().from(generationJob).where(eq(generationJob.userId, id));
    expect(row).toMatchObject({
      providerUsed: 'anthropic',
      status: 'succeeded',
      tokensIn: 20,
      tokensOut: 10,
    });
    expect(await service.usage(id)).toEqual({
      today: 1,
      limit: 200,
      byProvider: { anthropic: 1 },
    });
  });

  it('falls back to the next provider on failure, rate limit and invalid output', async () => {
    const { service, calls } = make({
      gemini: async () => {
        throw new AiProviderError('gemini', 'rate_limit', 'quota');
      },
      anthropic: async () => ({ german: 5 }), // fails Zod validation
    });
    await enable(service, 'gemini');
    await enable(service, 'anthropic');
    await enable(service, 'openai');
    const { id } = await t.createUser();
    const r = await service.generate(params(id));
    expect(r.provider).toBe('openai');
    expect(calls).toEqual(['gemini', 'anthropic', 'openai']);
    expect(r.attempts.map((a) => a.provider)).toEqual(['gemini', 'anthropic']);
  });

  it('retries once on a transient outage before falling back', async () => {
    let n = 0;
    const { service, calls } = make({
      gemini: async () => {
        n += 1;
        if (n === 1) throw new AiProviderError('gemini', 'unavailable', 'down');
        return { german: 'Brot', english: 'bread' };
      },
    });
    await enable(service, 'gemini');
    const { id } = await t.createUser();
    expect((await service.generate(params(id))).provider).toBe('gemini');
    expect(calls).toEqual(['gemini', 'gemini']);
  });

  it('reports a failure without secrets when every provider fails', async () => {
    const { service } = make({
      gemini: async () => {
        throw new AiProviderError('gemini', 'auth', 'gemini rejected the API key (HTTP 401).');
      },
    });
    await enable(service, 'gemini');
    const { id } = await t.createUser();
    const err = await service.generate(params(id)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiGenerationFailedError);
    expect((err as AiGenerationFailedError).attempts).toEqual([
      { provider: 'gemini', outcome: 'auth' },
    ]);
    expect(JSON.stringify(err)).not.toContain(TEST_KEY);
    // A failed generation does not use up the daily limit.
    expect((await service.usage(id)).today).toBe(0);
  });

  it('stops at once when the caller aborts', async () => {
    const ctl = new AbortController();
    const { service, calls } = make({
      gemini: async () => {
        ctl.abort();
        throw new AiProviderError('gemini', 'aborted', 'cancelled');
      },
    });
    await enable(service, 'gemini');
    await enable(service, 'openai');
    const { id } = await t.createUser();
    await expect(service.generate({ ...params(id), signal: ctl.signal })).rejects.toBeInstanceOf(
      AiGenerationFailedError,
    );
    expect(calls).toEqual(['gemini']);
  });

  it('ignores a provider that is enabled without a usable key', async () => {
    const { service } = make({});
    await enable(service, 'gemini');
    await t.db.update(providerConfig).set({ apiKeyEnc: 'v1:broken:broken:broken' });
    expect(await service.availableProviders()).toEqual([]);
  });

  it('completes the pipeline job row instead of inserting a second one', async () => {
    const { service } = make({});
    await enable(service, 'gemini');
    const { id } = await t.createUser();
    const [job] = await t.db
      .insert(generationJob)
      .values({ userId: id, input: 'Brot', status: 'running' })
      .returning();
    await service.generate({ ...params(id), jobId: job!.id });
    const rows = await t.db.select().from(generationJob).where(eq(generationJob.userId, id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: 'succeeded', providerUsed: 'gemini' });
  });
});

describe('per-user daily limit', () => {
  it('skips a provider whose limit is used up and fails with a limit error when none is left', async () => {
    const { service, calls } = make({});
    await enable(service, 'gemini', { dailyLimitPerUser: 1 });
    await enable(service, 'anthropic', { dailyLimitPerUser: 1 });
    const { id } = await t.createUser();
    expect((await service.generate(params(id))).provider).toBe('gemini');
    expect((await service.generate(params(id))).provider).toBe('anthropic');
    const err = await service.generate(params(id)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiLimitExceededError);
    expect((err as AiLimitExceededError).status).toBe(429);
    expect(calls).toEqual(['gemini', 'anthropic']);
    expect(await service.usage(id)).toEqual({
      today: 2,
      limit: 2,
      byProvider: { gemini: 1, anthropic: 1 },
    });
  });

  it('counts per user and per UTC day', async () => {
    let clock = new Date('2026-12-13T23:30:00Z');
    const { service } = make({}, () => clock);
    await enable(service, 'gemini', { dailyLimitPerUser: 1 });
    const alice = await t.createUser();
    const bob = await t.createUser();
    await service.generate(params(alice.id));
    await expect(service.generate(params(alice.id))).rejects.toBeInstanceOf(AiLimitExceededError);
    expect((await service.generate(params(bob.id))).provider).toBe('gemini'); // bob has his own budget
    expect((await service.usage(bob.id)).today).toBe(1);
    clock = new Date('2026-12-14T00:05:00Z'); // next UTC day
    expect((await service.generate(params(alice.id))).provider).toBe('gemini');
    expect((await service.usage(alice.id)).today).toBe(1);
  });

  it('requests sent at the same moment cannot pass the limit together', async () => {
    const { service, calls } = make({});
    await enable(service, 'gemini', { dailyLimitPerUser: 3 });
    const { id } = await t.createUser();
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, () => service.generate(params(id))),
    );
    expect(results.filter((r) => r.status === 'fulfilled').length).toBeLessThanOrEqual(3);
    expect(calls.length).toBeLessThanOrEqual(3);
    // Nothing stays reserved: the rest of the allowance can still be used, and not more.
    for (let i = calls.length; i < 3; i++) await service.generate(params(id));
    await expect(service.generate(params(id))).rejects.toBeInstanceOf(AiLimitExceededError);
    expect(calls).toHaveLength(3);
  });

  it('counts an unusable answer, which costs money, but not an outage', async () => {
    const fail = (kind: 'invalid_output' | 'unavailable') => () => {
      throw new AiProviderError('gemini', kind, 'x');
    };
    const { id } = await t.createUser();
    const outage = make({ gemini: fail('unavailable') });
    await enable(outage.service, 'gemini', { dailyLimitPerUser: 1 });
    await expect(outage.service.generate(params(id))).rejects.toThrow();
    const unusable = make({ gemini: fail('invalid_output') });
    await expect(unusable.service.generate(params(id))).rejects.toThrow();
    await expect(unusable.service.generate(params(id))).rejects.toBeInstanceOf(
      AiLimitExceededError,
    );
  });

  it('a provider that was never set up has a limit', async () => {
    const { service } = make({});
    expect((await service.store.get('gemini')).dailyLimitPerUser).toBe(100);
  });

  it('treats a limit of 0 as "no generations" and null as unlimited', async () => {
    const { service } = make({});
    await enable(service, 'gemini', { dailyLimitPerUser: 0 });
    const { id } = await t.createUser();
    await expect(service.generate(params(id))).rejects.toBeInstanceOf(AiLimitExceededError);
    await service.store.update('gemini', { dailyLimitPerUser: null });
    await service.generate(params(id));
    await service.generate(params(id));
    expect((await service.usage(id)).today).toBe(2);
  });
});

describe('store rules', () => {
  it('encrypts keys, never exposes them, and refuses to enable a provider without a key', async () => {
    const { service } = make({});
    await expect(service.store.update('gemini', { enabled: true })).rejects.toMatchObject({
      status: 400,
    });
    await service.store.update('gemini', { apiKey: TEST_KEY });
    const [row] = await t.db.select().from(providerConfig);
    expect(row!.apiKeyEnc).toMatch(/^v1:/);
    expect(row!.apiKeyEnc).not.toContain(TEST_KEY);
    const dto = service.store.toDto(await service.store.get('gemini'));
    expect(JSON.stringify(dto)).not.toContain(TEST_KEY);
    expect(dto).toMatchObject({ hasKey: true, enabled: false, model: 'gemini-3.1-flash-lite' });
    expect(dto.notice).toMatch(/improve its products/);
    await service.store.update('gemini', { apiKey: null });
    expect((await service.store.get('gemini')).hasKey).toBe(false);
  });

  it('only Ollama has a base URL, and it must be a plain http(s) URL', async () => {
    const { service } = make({});
    await expect(
      service.store.update('openai', { baseUrl: 'https://example.com' }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(service.store.update('ollama', { baseUrl: 'ftp://host' })).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      service.store.update('ollama', { baseUrl: 'http://u:p@host:11434' }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(service.store.update('ollama', { apiKey: 'x' })).rejects.toMatchObject({
      status: 400,
    });
    const saved = await service.store.update('ollama', {
      baseUrl: 'http://192.168.1.5:11434/',
      enabled: true,
    });
    expect(saved.baseUrl).toBe('http://192.168.1.5:11434');
    expect(await service.availableProviders()).toEqual(['ollama']);
  });
});

describe('real provider classes through the service', () => {
  it('uses safeFetch for the Ollama call (private network allowed for Ollama only)', async () => {
    const sf = fakeSafeFetch(() => ({
      json: {
        model: 'llama3.1',
        message: { content: '{"german":"Brot","english":"bread"}' },
        prompt_eval_count: 3,
        eval_count: 4,
      },
    }));
    const service = createAiService({ ...t.ctx, safeFetch: sf });
    await service.store.update('ollama', { enabled: true, baseUrl: 'http://10.0.0.7:11434' });
    const { id } = await t.createUser();
    const r = await service.generate(params(id));
    expect(r).toMatchObject({ provider: 'ollama', tokens: 7 });
    expect(sf.calls[0]!.opts.allowPrivateNetwork).toBe(true);
  });
});
