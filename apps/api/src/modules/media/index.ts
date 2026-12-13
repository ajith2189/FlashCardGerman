import { Router } from 'express';
import { notImplemented } from '../../lib/http.js';
import type { ModuleFactory } from '../types.js';

/**
 * Module "media". Owner: C (docs/OWNERSHIP.md). The endpoints below are the CONTRACT: paths are fixed,
 * bodies and responses use the schemas in @gvs/shared. Replace each stub with a real handler; add files in this
 * folder freely, but do not change the paths or edit modules/index.ts.
 */
export const createMediaModule: ModuleFactory = (ctx) => {
  const r = Router();
  r.use('/media', ctx.requireAuth);

  r.get('/media/audio/search', notImplemented('media'));
  r.get('/media/images/search', notImplemented('media'));
  r.post('/media/attach', notImplemented('media'));
  r.get('/media/:id/file', notImplemented('media'));
  r.get('/media/candidates/:id/preview', notImplemented('media'));

  return { name: 'media', router: r, jobs: [] };
};
