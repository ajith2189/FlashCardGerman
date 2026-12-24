import { Router } from 'express';
import type { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { syncPullQuerySchema, syncPushSchema } from '@gvs/shared';
import { authOf } from '../../auth/middleware.js';
import { HttpError } from '../../lib/errors.js';
import { uuidParam } from '../../lib/http.js';
import type { ModuleFactory } from '../types.js';
import { createOfflineMedia } from './media.js';
import { pull } from './pull.js';
import { createPushService } from './push.js';

/**
 * Module "sync" (offline stream). Push uploads review events (idempotent, answers which were applied, duplicate or
 * rejected); pull downloads what changed since a cursor; media serves files that may be kept on the device.
 */
export const createSyncModule: ModuleFactory = (ctx) => {
  const r = Router();
  const push = createPushService(ctx.db, (userId) => ctx.services.settings.get(userId));
  const offlineFile = createOfflineMedia(ctx);

  /**
   * A device queue belongs to one user, the session cookie possibly to another one by now (someone else signed in
   * in a second tab). The device says whose data it is syncing; a mismatch is refused before anything happens.
   */
  const sameUser: RequestHandler = (req, _res, next) => {
    const expected = req.get('x-gvs-user');
    if (expected !== undefined && expected !== authOf(req).userId)
      return next(
        new HttpError(
          409,
          'Conflict',
          'Another user is signed in now.',
          'urn:gvs:sync:different-user',
        ),
      );
    next();
  };
  r.use('/sync', ctx.requireAuth, sameUser);

  r.post('/sync/push', async (req, res) => {
    res.json(await push(authOf(req).userId, syncPushSchema.parse(req.body)));
  });

  r.get('/sync/pull', async (req, res) => {
    const { cursor, limit } = syncPullQuerySchema.parse(req.query);
    res.json(await pull(ctx.db, authOf(req).userId, cursor, limit));
  });

  const mediaLimit = rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => ctx.config.NODE_ENV === 'test',
    keyGenerator: (req) => req.auth?.userId ?? 'anon',
    validate: { keyGeneratorIpFallback: false },
  });
  r.get('/sync/media/:id', mediaLimit, async (req, res) => {
    const file = await offlineFile(authOf(req).userId, uuidParam(req.params.id, 'File'));
    res.type(file.mime).set('Content-Disposition', 'inline').send(file.body);
  });

  return { name: 'sync', router: r, jobs: [] };
};
