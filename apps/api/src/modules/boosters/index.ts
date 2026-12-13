import { Router } from 'express';
import { notImplemented } from '../../lib/http.js';
import type { ModuleFactory } from '../types.js';

/**
 * Module "boosters". Owner: Wave 4 (docs/OWNERSHIP.md). The endpoints below are the CONTRACT: paths are fixed,
 * bodies and responses use the schemas in @gvs/shared. Replace each stub with a real handler; add files in this
 * folder freely, but do not change the paths or edit modules/index.ts.
 */
export const createBoostersModule: ModuleFactory = (ctx) => {
  const r = Router();
  r.use('/boosters', ctx.requireAuth);

  r.get('/boosters/:kind', notImplemented('boosters'));
  r.post('/boosters/:kind/results', notImplemented('boosters'));

  return { name: 'boosters', router: r, jobs: [] };
};
