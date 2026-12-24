import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { toNodeHandler } from 'better-auth/node';
import type { Config } from './config.js';
import type { Db } from './db/client.js';
import { serializeRequest } from './lib/logger.js';
import type { Logger } from './lib/logger.js';
import { createAuth } from './auth/auth.js';
import { createAuthGuards } from './auth/middleware.js';
import { errorHandler, notFound, notFoundHandler } from './lib/errors.js';
import { csrfProtection, requireJson } from './security/csrf.js';
import { concurrencyLimit, createRateLimiters } from './security/rate-limit.js';
import { createInviteService } from './services/invites.js';
import { createSettingsService } from './services/settings.js';
import { createAccountService } from './services/account.js';
import { createDeckService } from './services/decks.js';
import { createNoteService } from './services/notes.js';
import { createSharingService } from './services/sharing.js';
import type { AppContext } from './context.js';
import { createMemoryQueue } from './jobs/queue.js';
import type { JobQueue } from './jobs/queue.js';
import { moduleFactories } from './modules/index.js';
import { createWorkspace } from './modules/imports/workspace.js';
import { buildUserAgent, createSafeFetch } from './security/safe-fetch.js';
import { deckRoutes } from './routes/decks.js';
import { noteRoutes } from './routes/notes.js';
import { sharedDeckRoutes } from './routes/shared-decks.js';
import { healthRoutes } from './routes/health.js';
import { inviteRoutes } from './routes/invites.js';
import { meRoutes } from './routes/me.js';
import { sessionRoutes } from './routes/session.js';
import { buildOpenApiDocument } from './routes/openapi.js';

export function createApp({
  config,
  db,
  logger,
  jobs = createMemoryQueue(),
  safeFetch = createSafeFetch({
    userAgent: buildUserAgent(config.APP_NAME, config.OUTBOUND_CONTACT),
  }),
}: {
  config: Config;
  db: Db;
  logger: Logger;
  jobs?: JobQueue;
  safeFetch?: AppContext['safeFetch'];
}) {
  const app = express();
  const auth = createAuth(db, config);
  const { requireAuth, requireAdmin } = createAuthGuards(auth);
  const limiters = createRateLimiters(config);

  app.disable('x-powered-by');
  if (config.TRUST_PROXY > 0) app.set('trust proxy', config.TRUST_PROXY);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
      strictTransportSecurity: config.NODE_ENV === 'production',
    }),
  );
  app.use(
    pinoHttp({
      logger,
      serializers: { req: serializeRequest },
      autoLogging: { ignore: (req) => req.url?.startsWith('/api/health') ?? false },
    }),
  );
  app.use('/api', limiters.general);
  // API responses carry user data: never cache them in shared caches.
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', csrfProtection(config.APP_ORIGIN));

  // Better Auth's HTTP surface is closed except sign-out (allowlist). Login and registration go
  // through our own routes, which never return the session token in a response body (ADR-003).
  // Future OAuth callbacks get added to this allowlist.
  const authHandler = toNodeHandler(auth);
  app.post('/api/auth/sign-out', (req, res) => void authHandler(req, res));
  app.all('/api/auth/*splat', (_req, _res, next) => next(notFound('Endpoint')));

  app.use('/api', requireJson);
  // Import files (.apkg / .csv) arrive as a raw body on this one route; everything else is JSON.
  // The session is checked first: nobody else may make the server hold 100 MB.
  app.post(
    '/api/imports',
    requireAuth,
    limiters.uploads,
    concurrencyLimit(2),
    express.raw({
      inflate: false, // a small compressed body could fill the memory

      type: ['application/octet-stream', 'application/zip', 'text/csv', 'text/plain'],
      limit: '100mb',
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.post(
    [
      '/api/generation/preview',
      '/api/stats/recommendations/refine',
      '/api/boosters/reader/translate',
      '/api/boosters/leeches/:noteId/hook-suggestion',
    ],
    requireAuth,
    limiters.ai,
  );
  app.post(
    ['/api/boosters/reader/analyse', '/api/study/schedule/check'],
    requireAuth,
    limiters.reader,
  );
  app.post('/api/session', limiters.loginAccount);

  const invites = createInviteService(db);
  const settings = createSettingsService(db);
  const accounts = createAccountService(db, createWorkspace({ config, db }));
  const decks = createDeckService(db);
  const notes = createNoteService(db);
  const sharing = createSharingService(db, decks, notes);
  const ctx: AppContext = {
    config,
    db,
    logger,
    auth,
    requireAuth,
    requireAdmin,
    limiters,
    safeFetch,
    jobs,
    services: { invites, settings, accounts, decks, notes, sharing },
  };

  const openApi = buildOpenApiDocument(config.APP_NAME);
  app.get('/api/openapi.json', (_req, res) => {
    res.json(openApi);
  });

  app.use('/api', healthRoutes(db));
  app.use('/api', sessionRoutes({ auth, limiter: limiters.login }));
  app.use(
    '/api',
    inviteRoutes({ db, auth, invites, requireAuth, requireAdmin, limiter: limiters.invites }),
  );
  app.use(
    '/api',
    meRoutes({ db, auth, settings, accounts, requireAuth, passwordLimiter: limiters.login }),
  );

  app.use('/api', deckRoutes(ctx));
  app.use('/api', noteRoutes(ctx));
  app.use('/api', sharedDeckRoutes(ctx));

  // Feature modules (study, lexicon, ai, media, ...). Stubs answer 501 until their stream is built.
  const modules = moduleFactories.map((create) => create(ctx));
  for (const m of modules) app.use('/api', m.router);

  app.use(notFoundHandler);
  app.use(errorHandler(logger));
  return { app, auth, ctx, jobDefinitions: modules.flatMap((m) => m.jobs ?? []) };
}
