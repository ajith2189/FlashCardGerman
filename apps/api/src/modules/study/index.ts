import { Router } from 'express';
import { notImplemented } from '../../lib/http.js';
import type { ModuleFactory } from '../types.js';

/**
 * Module "study". Owner: A (docs/OWNERSHIP.md). The endpoints below are the CONTRACT: paths are fixed,
 * bodies and responses use the schemas in @gvs/shared. Replace each stub with a real handler; add files in this
 * folder freely, but do not change the paths or edit modules/index.ts.
 */
export const createStudyModule: ModuleFactory = (ctx) => {
  const r = Router();
  r.use('/study', ctx.requireAuth);

  r.get('/study/queue', notImplemented('study'));
  r.post('/study/reviews', notImplemented('study'));
  r.post('/study/reviews/undo', notImplemented('study'));
  r.get('/study/cards/:id/preview', notImplemented('study'));

  return { name: 'study', router: r, jobs: [] };
};
