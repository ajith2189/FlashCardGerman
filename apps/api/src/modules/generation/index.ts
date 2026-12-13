import { Router } from 'express';
import { notImplemented } from '../../lib/http.js';
import type { ModuleFactory } from '../types.js';

/**
 * Module "generation". Owner: main (docs/OWNERSHIP.md). The endpoints below are the CONTRACT: paths are fixed,
 * bodies and responses use the schemas in @gvs/shared. Replace each stub with a real handler; add files in this
 * folder freely, but do not change the paths or edit modules/index.ts.
 */
export const createGenerationModule: ModuleFactory = (ctx) => {
  const r = Router();
  r.use('/generation', ctx.requireAuth);

  r.post('/generation/preview', notImplemented('generation'));
  r.post('/generation/commit', notImplemented('generation'));

  return { name: 'generation', router: r, jobs: [] };
};
