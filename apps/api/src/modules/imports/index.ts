import { Router } from 'express';
import { notImplemented } from '../../lib/http.js';
import type { ModuleFactory } from '../types.js';

/**
 * Module "imports". Owner: Wave 3 (docs/OWNERSHIP.md). The endpoints below are the CONTRACT: paths are fixed,
 * bodies and responses use the schemas in @gvs/shared. Replace each stub with a real handler; add files in this
 * folder freely, but do not change the paths or edit modules/index.ts.
 */
export const createImportsModule: ModuleFactory = (ctx) => {
  const r = Router();
  r.use('/exports', ctx.requireAuth);
  r.use('/imports', ctx.requireAuth);

  r.post('/imports', notImplemented('imports'));
  r.get('/imports/:id', notImplemented('imports'));
  r.post('/imports/:id/commit', notImplemented('imports'));
  r.get('/exports/anki', notImplemented('imports'));
  r.get('/exports/csv', notImplemented('imports'));

  return { name: 'imports', router: r, jobs: [] };
};
