import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createMemoryQueue } from '../src/jobs/queue.js';
import { buildUserAgent, createSafeFetch, isPrivateAddress } from '../src/security/safe-fetch.js';
import { createTestContext } from './helpers.js';

const ctx = createTestContext();
afterAll(() => ctx.close());

describe('access to module endpoints', () => {
  it('answers 401 without a session on every booster route', async () => {
    const id = randomUUID();
    for (const [method, path] of [
      ['post', '/api/boosters/results'],
      ['get', '/api/boosters/cloze'],
      ['get', `/api/boosters/conjugation/${id}`],
      ['get', '/api/boosters/leeches'],
      ['put', `/api/boosters/notes/${id}/memory-hook`],
      ['post', '/api/boosters/reader/analyse'],
      ['post', '/api/boosters/reader/entries'],
      ['post', '/api/boosters/reader/translate'],
      ['get', '/api/boosters/families'],
      ['get', '/api/boosters/weekly-report'],
    ] as const)
      expect((await request(ctx.app)[method](path).send({})).status, path).toBe(401);
  });

  it('keeps provider administration admin-only', async () => {
    const { agent } = await ctx.createUser();
    expect((await agent.get('/api/ai/providers')).status).toBe(403);
    expect((await agent.get('/api/ai/usage')).status).toBe(200);
    expect((await agent.post('/api/admin/lexicon/import').send({})).status).toBe(403);
  });
});

describe('safeFetch', () => {
  const ok = () => new Response('{"a":1}', { headers: { 'content-type': 'application/json' } });
  const make = (fetchImpl: typeof fetch, resolve = async () => ['93.184.216.34']) =>
    createSafeFetch({
      fetchImpl,
      resolve,
      userAgent: buildUserAgent('German Vocabulary Studio', 'me@example.org'),
    });

  it('sends an identifying User-Agent and parses JSON', async () => {
    let seen: Headers | undefined;
    const sf = make(async (_u, init) => {
      seen = new Headers(init?.headers);
      return ok();
    });
    const res = await sf('https://api.example.org/x?key=secret', {
      allowedHosts: ['api.example.org'],
    });
    expect(res.json()).toEqual({ a: 1 });
    expect(seen?.get('user-agent')).toBe('GermanVocabularyStudio/0.1 (+me@example.org)');
  });

  it('omits the contact when none is configured', () => {
    expect(buildUserAgent('German Vocabulary Studio', '')).toBe('GermanVocabularyStudio/0.1');
  });

  it('rejects hosts outside the allowlist, plain http, credentials and private addresses', async () => {
    const sf = make(async () => ok());
    await expect(
      sf('https://evil.example.com/', { allowedHosts: ['api.example.org'] }),
    ).rejects.toThrow(/not allowed/);
    await expect(
      sf('http://api.example.org/', { allowedHosts: ['api.example.org'] }),
    ).rejects.toThrow(/https/);
    await expect(
      sf('https://u:p@api.example.org/', { allowedHosts: ['api.example.org'] }),
    ).rejects.toThrow(/Credentials/);
    const priv = make(
      async () => ok(),
      async () => ['10.0.0.5'],
    );
    await expect(
      priv('https://api.example.org/', { allowedHosts: ['api.example.org'] }),
    ).rejects.toThrow(/address/);
    await expect(
      priv('https://api.example.org/', {
        allowedHosts: ['api.example.org'],
        allowPrivateNetwork: true,
      }),
    ).resolves.toBeTruthy();
    const wild = make(async () => ok());
    await expect(
      wild('https://a.upload.example.org/', { allowedHosts: ['*.upload.example.org'] }),
    ).resolves.toBeTruthy();
    await expect(
      wild('https://upload.example.org/', { allowedHosts: ['*.upload.example.org'] }),
    ).rejects.toThrow();
  });

  it('revalidates redirects (no hop to a disallowed host) and caps their number', async () => {
    const redirect = make(
      async () =>
        new Response(null, { status: 302, headers: { location: 'https://evil.example.com/' } }),
    );
    await expect(
      redirect('https://api.example.org/', { allowedHosts: ['api.example.org'] }),
    ).rejects.toThrow(/not allowed/);
    const loop = make(
      async () => new Response(null, { status: 302, headers: { location: '/again' } }),
    );
    await expect(
      loop('https://api.example.org/', { allowedHosts: ['api.example.org'] }),
    ).rejects.toThrow(/redirects/);
  });

  it('enforces the size cap and the content-type allowlist', async () => {
    const big = make(
      async () => new Response('x'.repeat(2000), { headers: { 'content-type': 'text/plain' } }),
    );
    await expect(
      big('https://api.example.org/', { allowedHosts: ['api.example.org'], maxBytes: 1000 }),
    ).rejects.toThrow(/too large/);
    const html = make(
      async () =>
        new Response('<html>', { headers: { 'content-type': 'text/html; charset=utf-8' } }),
    );
    await expect(
      html('https://api.example.org/', {
        allowedHosts: ['api.example.org'],
        allowedContentTypes: ['application/json'],
      }),
    ).rejects.toThrow(/content type/);
    await expect(
      html('https://api.example.org/', {
        allowedHosts: ['api.example.org'],
        allowedContentTypes: ['text/html'],
      }),
    ).resolves.toBeTruthy();
  });

  it('classifies private addresses', () => {
    for (const ip of [
      '127.0.0.1',
      '::ffff:7f00:1',
      '64:ff9b::7f00:1',
      '2002:7f00:1::',
      'fe90::1',
      '198.18.0.1',
      'not an address',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '::1',
      'fd00::1',
      '::ffff:10.0.0.1',
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '93.184.216.34', '2606:4700::1111'])
      expect(isPrivateAddress(ip), ip).toBe(false);
  });
});

describe('job queue', () => {
  it('runs registered handlers and de-duplicates by singleton key', async () => {
    const q = createMemoryQueue();
    const seen: unknown[] = [];
    await q.register([{ name: 'x.run', handler: async (d) => void seen.push(d) }]);
    expect(await q.enqueue('x.run', { n: 1 }, { singletonKey: 'k' })).not.toBeNull();
    expect(await q.enqueue('x.run', { n: 2 }, { singletonKey: 'k' })).toBeNull();
    await q.drain();
    expect(seen).toEqual([{ n: 1 }]);
  });
});
