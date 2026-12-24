import { Router } from 'express';
import type { ModuleFactory } from '../types.js';
import { addPracticeRoutes } from './practice/index.js';
import { addCardRoutes } from './cards/index.js';
import { addReaderRoutes } from './reader/index.js';
import { addInsightRoutes } from './insights/index.js';
import { addResultRoutes } from './results.js';

/**
 * Module "boosters" (Phase 9). SHARED file: every Wave 4 stream owns one subfolder and its routes
 * (docs/OWNERSHIP.md §8). All paths start with /boosters and need a session.
 */
export const createBoostersModule: ModuleFactory = (ctx) => {
  const r = Router();
  r.use('/boosters', ctx.requireAuth);
  addResultRoutes(r, ctx);
  addPracticeRoutes(r, ctx);
  addCardRoutes(r, ctx);
  addReaderRoutes(r, ctx);
  addInsightRoutes(r, ctx);
  return { name: 'boosters', router: r, jobs: [] };
};
