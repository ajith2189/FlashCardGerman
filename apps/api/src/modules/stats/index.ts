import { Router } from 'express';
import { authOf } from '../../auth/middleware.js';
import { uuidParam } from '../../lib/http.js';
import { createAiService } from '../ai/service.js';
import { createLexiconService } from '../lexicon/service.js';
import type { ModuleFactory } from '../types.js';
import { createRecommendationService } from './recommendations.js';
import { addRecommendationSchema, recommendationQuerySchema } from './schemas.js';
import { createStatsService } from './service.js';

/**
 * Module "stats" (Phase 7). Every figure about the past is computed from review_log on request; nothing is stored,
 * so nothing can drift. All queries are scoped to the signed-in user; foreign ids answer 404.
 */
export const createStatsModule: ModuleFactory = (ctx) => {
  const r = Router();
  const stats = createStatsService(ctx.db, (userId) => ctx.services.settings.get(userId));
  const recommendations = createRecommendationService(ctx, {
    lexicon: createLexiconService(ctx.db),
    ai: createAiService(ctx),
  });
  r.use('/stats', ctx.requireAuth);

  r.get('/stats/summary', async (req, res) => {
    res.json((await stats.details(authOf(req).userId)).summary);
  });

  /** The summary plus everything else the statistics page shows. */
  r.get('/stats/details', async (req, res) => {
    res.json(await stats.details(authOf(req).userId));
  });

  r.get('/stats/recommendations', async (req, res) => {
    const query = recommendationQuerySchema.parse(req.query);
    res.json(await recommendations.list(authOf(req).userId, query, { ai: false }));
  });

  /** Same list, ordered by the AI provider. A POST because it uses up the user's daily AI allowance. */
  r.post('/stats/recommendations/refine', async (req, res) => {
    const query = recommendationQuerySchema.parse(req.body ?? {});
    res.json(await recommendations.list(authOf(req).userId, query, { ai: true }));
  });

  r.post('/stats/recommendations/:id/add', async (req, res) => {
    const id = uuidParam(req.params.id, 'Recommendation');
    const { deckId } = addRecommendationSchema.parse(req.body);
    const result = await recommendations.add(authOf(req).userId, id, deckId);
    res.status(result.created ? 201 : 200).json(result);
  });

  r.post('/stats/recommendations/:id/dismiss', async (req, res) => {
    const id = uuidParam(req.params.id, 'Recommendation');
    res.json(await recommendations.dismiss(authOf(req).userId, id));
  });

  return { name: 'stats', router: r, jobs: [] };
};
