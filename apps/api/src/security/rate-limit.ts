import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { HttpError } from '../lib/errors.js';
import type { Config } from '../config.js';

/** Rate limiters for sensitive routes (single-process memory store is fine for a few users). */
export function createRateLimiters(config: Pick<Config, 'NODE_ENV'>) {
  const skip = () => config.NODE_ENV === 'test';
  const common = { standardHeaders: 'draft-8' as const, legacyHeaders: false, skip };
  /** Behind requireAuth: a signed-in user is counted by account, whatever the network looks like. */
  const perUser = {
    ...common,
    keyGenerator: (req: Parameters<RequestHandler>[0]) => req.auth?.userId ?? 'anon',
    validate: { keyGeneratorIpFallback: false },
  };
  return {
    /** Failed sign-ins per account, for an attacker with many addresses. High enough not to lock out a forgetful user. */
    loginAccount: rateLimit({
      ...common,
      windowMs: 15 * 60_000,
      limit: 40,
      skipSuccessfulRequests: true,
      keyGenerator: (req) => {
        const email = (req.body as { email?: unknown } | undefined)?.email;
        return typeof email === 'string' ? email.trim().toLowerCase().slice(0, 320) : 'none';
      },
      validate: { keyGeneratorIpFallback: false },
    }),
    /** Requests that can cost money at an AI provider. */
    ai: rateLimit({ ...perUser, windowMs: 60_000, limit: 20 }),
    /** Expensive text analysis. */
    reader: rateLimit({ ...perUser, windowMs: 60_000, limit: 30 }),
    uploads: rateLimit({ ...perUser, windowMs: 15 * 60_000, limit: 20 }),
    login: rateLimit({ ...common, windowMs: 15 * 60_000, limit: 10 }),
    invites: rateLimit({ ...common, windowMs: 15 * 60_000, limit: 20 }),
    general: rateLimit({ ...common, windowMs: 60_000, limit: 300 }),
  };
}

/** At most `max` requests at a time: each of them holds a large body in memory. */
export function concurrencyLimit(max: number): RequestHandler {
  let running = 0;
  return (_req, res, next) => {
    if (running >= max)
      return next(
        new HttpError(429, 'Too Many Requests', 'Other files are being uploaded. Try again soon.'),
      );
    running += 1;
    res.once('close', () => (running -= 1));
    next();
  };
}
