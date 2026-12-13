import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { pino } from 'pino';
import request from 'supertest';
import { providerConfig } from '../../src/db/schema.js';
import { REDACT_PATHS } from '../../src/lib/logger.js';
import type { Logger } from '../../src/lib/logger.js';
import { recordUsage } from '../../src/modules/ai/usage.js';
import { makeApp } from '../lexicon/app.js';
import { fakeSafeFetch, fixture, TEST_KEY } from './helpers.js';

const logLines: string[] = [];
const logger = pino(
  { level: 'trace', redact: { paths: REDACT_PATHS, censor: '[redacted]' } },
  { write: (line: string) => void logLines.push(line) },
) as unknown as Logger;
let failModels = false;
const safeFetch = fakeSafeFetch(() =>
  failModels
    ? { status: 401, json: fixture('anthropic-error-401.json') }
    : { json: fixture('gemini-model.json') },
);
const t = makeApp({ logger, safeFetch });
let admin: Awaited<ReturnType<typeof t.createUser>>;
let member: Awaited<ReturnType<typeof t.createUser>>;

beforeAll(async () => {
  admin = await t.createUser('admin');
  member = await t.createUser('member');
});
beforeEach(async () => {
  failModels = false;
  await t.db.execute(sql`delete from provider_config`);
  await t.db.execute(sql`delete from generation_job`);
});
afterAll(() => t.close());

describe('/api/ai/providers (admin only)', () => {
  it('rejects anonymous users and members', async () => {
    expect((await request(t.app).get('/api/ai/providers')).status).toBe(401);
    expect((await member.agent.get('/api/ai/providers')).status).toBe(403);
    expect(
      (await member.agent.put('/api/ai/providers/gemini').send({ enabled: true })).status,
    ).toBe(403);
    expect((await member.agent.post('/api/ai/providers/gemini/test').send({})).status).toBe(403);
  });

  it('lists all four providers with defaults, a notice for Gemini and no key material', async () => {
    const res = await admin.agent.get('/api/ai/providers');
    expect(res.status).toBe(200);
    expect(res.body.map((p: { provider: string }) => p.provider)).toEqual([
      'gemini',
      'anthropic',
      'openai',
      'ollama',
    ]);
    expect(res.body[0]).toMatchObject({
      enabled: false,
      hasKey: false,
      model: 'gemini-3.1-flash-lite',
    });
    expect(res.body[0].notice).toMatch(/improve its products/);
    expect(res.body[1].notice).toBeNull();
  });

  it('stores the key encrypted, answers with hasKey only and never logs the key', async () => {
    logLines.length = 0;
    const put = await admin.agent.put('/api/ai/providers/gemini').send({
      apiKey: TEST_KEY,
      enabled: true,
      model: 'gemini-3.5-flash-lite',
      dailyLimitPerUser: 25,
      priority: 3,
    });
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({
      provider: 'gemini',
      enabled: true,
      hasKey: true,
      model: 'gemini-3.5-flash-lite',
      dailyLimitPerUser: 25,
      priority: 3,
    });
    expect(JSON.stringify(put.body)).not.toContain(TEST_KEY);
    const [row] = await t.db
      .select()
      .from(providerConfig)
      .where(eq(providerConfig.provider, 'gemini'));
    expect(row!.apiKeyEnc).not.toContain(TEST_KEY);
    expect(JSON.stringify((await admin.agent.get('/api/ai/providers')).body)).not.toContain(
      TEST_KEY,
    );
    // A later update without apiKey keeps the key; null removes it.
    expect(
      (await admin.agent.put('/api/ai/providers/gemini').send({ priority: 4 })).body.hasKey,
    ).toBe(true);
    const cleared = await admin.agent
      .put('/api/ai/providers/gemini')
      .send({ apiKey: null, enabled: false });
    expect(cleared.body.hasKey).toBe(false);
    expect(logLines.join('\n')).not.toContain(TEST_KEY);
    expect(logLines.join('\n')).toContain('ai provider settings updated');
  });

  it('validates input', async () => {
    expect((await admin.agent.put('/api/ai/providers/nope').send({})).status).toBe(404);
    expect((await admin.agent.put('/api/ai/providers/gemini').send({ priority: -1 })).status).toBe(
      400,
    );
    expect(
      (await admin.agent.put('/api/ai/providers/gemini').send({ baseUrl: 'not a url' })).status,
    ).toBe(400);
    expect((await admin.agent.put('/api/ai/providers/gemini').send({ enabled: true })).status).toBe(
      400,
    );
    expect(
      (await admin.agent.put('/api/ai/providers/openai').send({ baseUrl: 'https://x.example' }))
        .status,
    ).toBe(400);
  });

  it('tests the connection through safeFetch with a safe message', async () => {
    expect((await admin.agent.post('/api/ai/providers/gemini/test').send({})).body).toMatchObject({
      ok: false,
      message: 'No API key is stored for this provider.',
    });
    await admin.agent.put('/api/ai/providers/gemini').send({ apiKey: TEST_KEY });
    logLines.length = 0;
    const good = await admin.agent.post('/api/ai/providers/gemini/test').send({});
    expect(good.body).toMatchObject({ ok: true });
    expect(good.body.latencyMs).toBeGreaterThanOrEqual(0);
    expect(safeFetch.calls.at(-1)!.opts.allowedHosts).toEqual([
      'generativelanguage.googleapis.com',
    ]);
    failModels = true;
    const bad = await admin.agent.post('/api/ai/providers/gemini/test').send({});
    expect(bad.status).toBe(200);
    expect(bad.body.ok).toBe(false);
    expect(JSON.stringify(bad.body)).not.toContain(TEST_KEY);
    expect(logLines.join('\n')).not.toContain(TEST_KEY);
  });
});

describe('GET /api/ai/usage', () => {
  it('returns only the caller own usage for today', async () => {
    await admin.agent
      .put('/api/ai/providers/gemini')
      .send({ apiKey: TEST_KEY, enabled: true, dailyLimitPerUser: 5 });
    const rec = (userId: string, provider: string, now = new Date()) =>
      recordUsage(t.db, { userId, provider, model: 'm', tokensIn: 1, tokensOut: 1, now });
    await rec(member.id, 'gemini');
    await rec(member.id, 'gemini');
    await rec(member.id, 'gemini', new Date(Date.now() - 3 * 24 * 3600 * 1000)); // an older day
    await rec(admin.id, 'gemini');
    expect((await member.agent.get('/api/ai/usage')).body).toEqual({
      today: 2,
      limit: 5,
      byProvider: { gemini: 2 },
    });
    expect((await admin.agent.get('/api/ai/usage')).body).toEqual({
      today: 1,
      limit: 5,
      byProvider: { gemini: 1 },
    });
    const fresh = await t.createUser();
    expect((await fresh.agent.get('/api/ai/usage')).body).toEqual({
      today: 0,
      limit: 5,
      byProvider: {},
    });
    expect((await request(t.app).get('/api/ai/usage')).status).toBe(401);
  });
});
