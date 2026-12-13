import { Router } from 'express';
import { studyQueueQuerySchema, submitReviewSchema, undoReviewSchema } from '@gvs/shared';
import { authOf } from '../../auth/middleware.js';
import { uuidParam } from '../../lib/http.js';
import type { ModuleFactory } from '../types.js';
import { createStudyService } from './service.js';

/**
 * Module "study" (Stream A). Reviews are an idempotent event log keyed by clientReviewId (ADR-011);
 * undo is an event too. Every query is scoped to the signed-in user; foreign ids answer 404.
 */
export const createStudyModule: ModuleFactory = (ctx) => {
  const r = Router();
  const study = createStudyService(ctx.db, (userId) => ctx.services.settings.get(userId));
  r.use('/study', ctx.requireAuth);

  r.get('/study/queue', async (req, res) => {
    res.json(await study.queue(authOf(req).userId, studyQueueQuerySchema.parse(req.query)));
  });

  r.post('/study/reviews', async (req, res) => {
    const result = await study.submit(authOf(req).userId, submitReviewSchema.parse(req.body));
    res.status(result.duplicate ? 200 : 201).json(result);
  });

  r.post('/study/reviews/undo', async (req, res) => {
    res.json(await study.undo(authOf(req).userId, undoReviewSchema.parse(req.body)));
  });

  r.get('/study/cards/:id/preview', async (req, res) => {
    res.json(await study.preview(authOf(req).userId, uuidParam(req.params.id, 'Card')));
  });

  return { name: 'study', router: r, jobs: [] };
};
