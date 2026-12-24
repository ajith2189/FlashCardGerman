import { Router } from 'express';
import {
  applyScheduleSchema,
  studyQueueQuerySchema,
  submitReviewSchema,
  undoReviewSchema,
} from '@gvs/shared';
import { authOf } from '../../auth/middleware.js';
import { uuidParam } from '../../lib/http.js';
import type { ModuleFactory } from '../types.js';
import { createScheduleService } from './schedule.js';
import { createStudyService } from './service.js';

/**
 * Module "study" (Stream A). Reviews are an idempotent event log keyed by clientReviewId (ADR-011);
 * undo is an event too. Every query is scoped to the signed-in user; foreign ids answer 404.
 */
export const createStudyModule: ModuleFactory = (ctx) => {
  const r = Router();
  const study = createStudyService(ctx.db, (userId) => ctx.services.settings.get(userId));
  const schedule = createScheduleService(ctx.db, ctx.services.settings);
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

  r.post('/study/schedule/check', async (req, res) => {
    res.json(await schedule.check(authOf(req).userId));
  });

  r.post('/study/schedule/apply', async (req, res) => {
    const { proposalId } = applyScheduleSchema.parse(req.body);
    res.json(await schedule.apply(authOf(req).userId, proposalId));
  });

  r.delete('/study/schedule', async (req, res) => {
    res.json(await schedule.reset(authOf(req).userId));
  });

  return { name: 'study', router: r, jobs: [] };
};
