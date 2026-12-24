import type { Router } from 'express';
import { confusablesQuerySchema, practiceQuerySchema, saveConfusableSchema } from '@gvs/shared';
import { authOf } from '../../../auth/middleware.js';
import type { AppContext } from '../../../context.js';
import { createArticleService } from './articles.js';
import { createConfusableService } from './confusables.js';
import { createListeningService } from './listening.js';

/**
 * Routes of the "practice" stream (docs/OWNERSHIP.md §8): article trainer, listening drill, confusable pairs. All of
 * them read the signed-in user's own notes; answers are stored by POST /boosters/results. Nothing here touches a card.
 */
export function addPracticeRoutes(r: Router, ctx: AppContext) {
  const articles = createArticleService(ctx.db);
  const listening = createListeningService(ctx.db);
  const confusables = createConfusableService(ctx.db);

  r.get('/boosters/article-quiz', async (req, res) => {
    res.json(await articles.quiz(authOf(req).userId, practiceQuerySchema.parse(req.query)));
  });
  r.get('/boosters/gender-mastery', async (req, res) => {
    res.json(await articles.mastery(authOf(req).userId));
  });
  r.get('/boosters/listening', async (req, res) => {
    res.json(await listening.drill(authOf(req).userId, practiceQuerySchema.parse(req.query)));
  });
  r.get('/boosters/confusables', async (req, res) => {
    const { limit } = confusablesQuerySchema.parse(req.query);
    res.json(await confusables.list(authOf(req).userId, limit));
  });
  r.put('/boosters/confusables', async (req, res) => {
    res.json(await confusables.save(authOf(req).userId, saveConfusableSchema.parse(req.body)));
  });
}
