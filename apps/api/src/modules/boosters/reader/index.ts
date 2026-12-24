import type { Router } from 'express';
import {
  familiesQuerySchema,
  readerAnalyseSchema,
  readerEntriesRequestSchema,
  readerTranslateSchema,
} from '@gvs/shared';
import { authOf } from '../../../auth/middleware.js';
import type { AppContext } from '../../../context.js';
import { createAiService } from '../../ai/service.js';
import { createLexiconService } from '../../lexicon/service.js';
import { wordFamily } from './families.js';
import { createReaderService } from './service.js';

/** Routes of the "reader" stream (docs/OWNERSHIP.md §8): text reader and word families. */
export function addReaderRoutes(r: Router, ctx: AppContext) {
  const reader = createReaderService(ctx, {
    lexicon: createLexiconService(ctx.db),
    ai: createAiService(ctx),
  });

  r.post('/boosters/reader/analyse', async (req, res) => {
    const { text } = readerAnalyseSchema.parse(req.body);
    res.json(await reader.analyse(authOf(req).userId, text));
  });
  r.post('/boosters/reader/entries', async (req, res) => {
    const { entryIds } = readerEntriesRequestSchema.parse(req.body);
    res.json(await reader.entries(authOf(req).userId, entryIds));
  });
  r.post('/boosters/reader/translate', async (req, res) => {
    const { sentence } = readerTranslateSchema.parse(req.body);
    res.json(await reader.translate(authOf(req).userId, sentence));
  });
  r.get('/boosters/families', async (req, res) => {
    const target = familiesQuerySchema.parse(req.query);
    res.json(await wordFamily(ctx.db, authOf(req).userId, target));
  });
}
