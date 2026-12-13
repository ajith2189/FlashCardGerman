import { Router } from 'express';
import { createNoteSchema, generateRequestSchema } from '@gvs/shared';
import { authOf } from '../../auth/middleware.js';
import { createAiService } from '../ai/service.js';
import { createLexiconService } from '../lexicon/service.js';
import type { ModuleFactory } from '../types.js';
import { createGenerationService } from './service.js';

/**
 * Module "generation" (main agent): dictionary first, then Tatoeba examples, then AI only for gaps.
 * POST /generation/preview builds a draft with per-field provenance; nothing is saved.
 * POST /generation/commit saves the (user-edited) draft as a note with its cards.
 */
export const createGenerationModule: ModuleFactory = (ctx) => {
  const r = Router();
  r.use('/generation', ctx.requireAuth);
  const generation = createGenerationService(ctx, {
    lexicon: createLexiconService(ctx.db),
    ai: createAiService(ctx),
  });

  r.post('/generation/preview', async (req, res) => {
    const input = generateRequestSchema.parse(req.body);
    res.json(await generation.preview(authOf(req).userId, input));
  });

  r.post('/generation/commit', async (req, res) => {
    const input = createNoteSchema.parse(req.body);
    res.status(201).json(await ctx.services.notes.create(authOf(req).userId, input));
  });

  return { name: 'generation', router: r, jobs: [] };
};
