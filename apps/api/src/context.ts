import type { RequestHandler } from 'express';
import type { Auth } from './auth/auth.js';
import type { Config } from './config.js';
import type { Db } from './db/client.js';
import type { JobQueue } from './jobs/queue.js';
import type { Logger } from './lib/logger.js';
import type { createRateLimiters } from './security/rate-limit.js';
import type { SafeFetch } from './security/safe-fetch.js';
import type { AccountService } from './services/account.js';
import type { DeckService } from './services/decks.js';
import type { InviteService } from './services/invites.js';
import type { NoteService } from './services/notes.js';
import type { SettingsService } from './services/settings.js';
import type { SharingService } from './services/sharing.js';

/**
 * Everything a route module or job handler may use. Built once in app.ts.
 * SHARED contract (docs/OWNERSHIP.md): workers read from it, they do not edit it.
 */
export interface AppContext {
  config: Config;
  db: Db;
  logger: Logger;
  auth: Auth;
  /** Rejects unauthenticated requests (401) and sets req.auth. */
  requireAuth: RequestHandler;
  /** Rejects non-admins (403). Use after requireAuth. */
  requireAdmin: RequestHandler;
  limiters: ReturnType<typeof createRateLimiters>;
  /** The only way to call third-party HTTP APIs (allowlist, SSRF guard, size and time caps). */
  safeFetch: SafeFetch;
  /** Background jobs (pg-boss in production, in-memory in tests). */
  jobs: JobQueue;
  services: {
    invites: InviteService;
    settings: SettingsService;
    accounts: AccountService;
    decks: DeckService;
    notes: NoteService;
    sharing: SharingService;
  };
}
