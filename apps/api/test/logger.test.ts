import { DrizzleQueryError, sql } from 'drizzle-orm';
import { pino } from 'pino';
import { afterAll, describe, expect, it } from 'vitest';
import { errorLogging } from '../src/lib/logger.js';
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
