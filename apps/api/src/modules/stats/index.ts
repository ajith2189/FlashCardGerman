import { Router } from 'express';
import { notImplemented } from '../../lib/http.js';
import type { ModuleFactory } from '../types.js';

/**
 * Module "stats". Owner: Wave 3 (docs/OWNERSHIP.md). The endpoints below are the CONTRACT: paths are fixed,
 * bodies and responses use the schemas in @gvs/shared. Replace each stub with a real handler; add files in this
 * folder freely, but do not change the paths or edit modules/index.ts.
 */
export const createStatsModule: ModuleFactory = (ctx) => {
  const r = Router();
  r.use('/stats', ctx.requireAuth);

  r.get('/stats/summary', notImplemented('stats'));
  r.get('/stats/recommendations', notImplemented('stats'));
  r.post('/stats/recommendations/:id/dismiss', notImplemented('stats'));

  return { name: 'stats', router: r, jobs: [] };
};
