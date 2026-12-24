import { DrizzleQueryError, sql } from 'drizzle-orm';
import { pino } from 'pino';
import { afterAll, describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import express from 'express';
import request from 'supertest';
import { errorLogging, serializeRequest } from '../src/lib/logger.js';
import { concurrencyLimit, createRateLimiters } from '../src/security/rate-limit.js';
import { createTestContext } from './helpers.js';

/** The same error, logged in every way the code could do it. */
const logged = (err: unknown) => {
  let out = '';
  const logger = pino(errorLogging, { write: (s: string) => (out += s) });
  logger.error({ err }, 'unhandled error');
  logger.error({ err });
  logger.error(err);
  return out;
};

describe('requests in the log', () => {
  it('leaves out searches and the secret of a share link', () => {
    expect(serializeRequest({ id: 1, method: 'GET', url: '/api/notes?q=geheim' })).toEqual({
      id: 1,
      method: 'GET',
      url: '/api/notes',
    });
    expect(serializeRequest({ url: '/api/share-links/s3cret/accept?x=1' }).url).toBe(
      '/api/share-links/[token]/accept',
    );
  });
});

describe('limits', () => {
  it('lets only a few large uploads in at a time, and frees the place in any case', () => {
    const limit = concurrencyLimit(1);
    const run = () => {
      const res = new EventEmitter();
      let result: unknown = 'none';
      limit({} as never, res as never, (err?: unknown) => (result = err ?? 'passed'));
      return { res, result: () => result };
    };
    const first = run();
    expect(first.result()).toBe('passed');
    expect(run().result()).toMatchObject({ status: 429 });
    first.res.emit('close');
    expect(run().result()).toBe('passed');
  });

  it('counts failed sign-ins per account, whatever the address', async () => {
    const { loginAccount } = createRateLimiters({ NODE_ENV: 'production' });
    const app = express();
    app.use(express.json());
    app.post('/s', loginAccount, (_req, res) => void res.status(401).end());
    const send = (email: string) => request(app).post('/s').send({ email });
    for (let i = 0; i < 40; i++) expect((await send('Anna@example.org')).status).toBe(401);
    expect((await send(' anna@example.org')).status).toBe(429);
    expect((await send('ben@example.org')).status).toBe(401);
  });
});

describe('errors in the log', () => {
  const ctx = createTestContext();
  afterAll(() => ctx.close());

  it('names the statement and the code of a failed query, but no values', async () => {
    const err: unknown = await ctx.db.execute(sql`select ${'geheimes Wort'}::uuid`).then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(DrizzleQueryError);
    expect((err as Error).message).toContain('geheimes Wort'); // otherwise this test proves nothing
    const out = logged(err);
    expect(out).toContain('22P02');
    expect(out).toContain('::uuid');
    expect(out).not.toContain('geheimes');
    const wrapped = logged(new Error('Import failed', { cause: err }));
    expect(wrapped).toContain('Import failed');
    expect(wrapped).toContain('22P02');
    expect(wrapped).not.toContain('geheimes');
  });

  it('leaves out values with several lines and the details of a constraint', () => {
    const cause = Object.assign(new Error('duplicate key'), {
      severity: 'ERROR',
      code: '23505',
      constraint: 'user_email_unique',
      detail: 'Key (email)=(anna@example.org) already exists.',
    });
    const out = logged(new DrizzleQueryError('insert into x', ['eins\n    at zwei\ndrei'], cause));
    expect(out).toContain('user_email_unique');
    expect(out).not.toMatch(/anna|eins|zwei|drei/);
  });

  it('keeps ordinary errors as they are', () => {
    const out = logged(new TypeError('x is not a function'));
    expect(out).toContain('x is not a function');
    expect(out).toContain('logger.test.ts');
  });
});
