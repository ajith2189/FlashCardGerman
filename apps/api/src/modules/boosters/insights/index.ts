import type { Router } from 'express';
import { weeklyReportQuerySchema } from '@gvs/shared';
import { authOf } from '../../../auth/middleware.js';
import type { AppContext } from '../../../context.js';
import { createReportService } from './service.js';

/** Routes of the "insights" stream (docs/OWNERSHIP.md §8). Everything is computed on request from the user's own rows. */
export function addInsightRoutes(r: Router, ctx: AppContext) {
  const report = createReportService(ctx.db, (userId) => ctx.services.settings.get(userId));

  r.get('/boosters/weekly-report', async (req, res) => {
    const { week } = weeklyReportQuerySchema.parse(req.query);
    res.json(await report.weekly(authOf(req).userId, week));
  });
}
