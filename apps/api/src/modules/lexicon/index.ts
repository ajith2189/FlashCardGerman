import { Router } from 'express';
import { notImplemented } from '../../lib/http.js';
import type { ModuleFactory } from '../types.js';

/**
 * Module "lexicon". Owner: B (docs/OWNERSHIP.md). The endpoints below are the CONTRACT: paths are fixed,
 * bodies and responses use the schemas in @gvs/shared. Replace each stub with a real handler; add files in this
 * folder freely, but do not change the paths or edit modules/index.ts.
 */
export const createLexiconModule: ModuleFactory = (ctx) => {
  const r = Router();
  r.use('/admin', ctx.requireAuth, ctx.requireAdmin);
  r.use('/lexicon', ctx.requireAuth);

  r.get('/lexicon/lookup', notImplemented('lexicon'));
  r.get('/lexicon/sentences', notImplemented('lexicon'));
  r.post('/admin/lexicon/import', notImplemented('lexicon'));
  r.get('/admin/lexicon/status', notImplemented('lexicon'));

  return { name: 'lexicon', router: r, jobs: [] };
};
