import { rateLimit } from 'express-rate-limit';
import type { Config } from '../config.js';

/** Rate limiters for sensitive routes (single-process memory store is fine for a few users). */
export function createRateLimiters(config: Pick<Config, 'NODE_ENV'>) {
  const skip = () => config.NODE_ENV === 'test';
  const common = { standardHeaders: 'draft-8' as const, legacyHeaders: false, skip };
  return {
    login: rateLimit({ ...common, windowMs: 15 * 60_000, limit: 10 }),
    invites: rateLimit({ ...common, windowMs: 15 * 60_000, limit: 20 }),
    general: rateLimit({ ...common, windowMs: 60_000, limit: 300 }),
  };
}
