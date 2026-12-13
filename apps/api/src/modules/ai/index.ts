import { Router } from 'express';
import { notImplemented } from '../../lib/http.js';
import type { ModuleFactory } from '../types.js';

/**
 * Module "ai". Owner: B (docs/OWNERSHIP.md). The endpoints below are the CONTRACT: paths are fixed,
 * bodies and responses use the schemas in @gvs/shared. Replace each stub with a real handler; add files in this
 * folder freely, but do not change the paths or edit modules/index.ts.
 */
export const createAiModule: ModuleFactory = (ctx) => {
  const r = Router();
  r.use('/ai', ctx.requireAuth);
  r.use('/ai/providers', ctx.requireAdmin);

  r.get('/ai/providers', notImplemented('ai'));
  r.put('/ai/providers/:provider', notImplemented('ai'));
  r.post('/ai/providers/:provider/test', notImplemented('ai'));
  r.get('/ai/usage', notImplemented('ai'));

  return { name: 'ai', router: r, jobs: [] };
};
