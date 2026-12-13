import { Router } from 'express';
import { notImplemented } from '../../lib/http.js';
import type { ModuleFactory } from '../types.js';

/**
 * Module "sync". Owner: Wave 3 (docs/OWNERSHIP.md). The endpoints below are the CONTRACT: paths are fixed,
 * bodies and responses use the schemas in @gvs/shared. Replace each stub with a real handler; add files in this
 * folder freely, but do not change the paths or edit modules/index.ts.
 */
export const createSyncModule: ModuleFactory = (ctx) => {
  const r = Router();
  r.use('/sync', ctx.requireAuth);

  r.post('/sync/push', notImplemented('sync'));
  r.get('/sync/pull', notImplemented('sync'));

  return { name: 'sync', router: r, jobs: [] };
};
