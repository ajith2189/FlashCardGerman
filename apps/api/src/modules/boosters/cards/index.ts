import type { Router } from 'express';
import {
  clozeQuerySchema,
  createClozeSchema,
  splitNoteSchema,
  updateMemoryHookSchema,
} from '@gvs/shared';
import { authOf } from '../../../auth/middleware.js';
import type { AppContext } from '../../../context.js';
import { uuidParam } from '../../../lib/http.js';
import { createAiService } from '../../ai/service.js';
import { createClozeService } from './cloze.js';
import { createConjugationService } from './conjugation.js';
import { createLeechService } from './leeches.js';

/** Routes of the "cards" stream (docs/OWNERSHIP.md §8). */
export function addCardRoutes(r: Router, ctx: AppContext) {
  const cloze = createClozeService(ctx.db);
  const conjugation = createConjugationService(ctx.db);
  const leeches = createLeechService(ctx.db, { ai: createAiService(ctx) });

  r.get('/boosters/cloze', async (req, res) => {
    const { noteId } = clozeQuerySchema.parse(req.query);
    res.json(await cloze.options(authOf(req).userId, noteId));
  });

  r.post('/boosters/cloze', async (req, res) => {
    const result = await cloze.create(authOf(req).userId, createClozeSchema.parse(req.body));
    res.status(result.created ? 201 : 200).json(result);
  });

  r.delete('/boosters/cloze/:cardId', async (req, res) => {
    await cloze.remove(authOf(req).userId, uuidParam(req.params.cardId, 'Gap card'));
    res.status(204).end();
  });

  r.get('/boosters/conjugation/:noteId', async (req, res) => {
    res.json(await conjugation.get(authOf(req).userId, uuidParam(req.params.noteId, 'Note')));
  });

  r.get('/boosters/leeches', async (req, res) => {
    res.json(await leeches.list(authOf(req).userId));
  });

  /** Returns a suggestion and saves nothing. A POST because it uses up the user's daily AI allowance. */
  r.post('/boosters/leeches/:noteId/hook-suggestion', async (req, res) => {
    res.json(await leeches.suggestHook(authOf(req).userId, uuidParam(req.params.noteId, 'Note')));
  });

  r.put('/boosters/notes/:noteId/memory-hook', async (req, res) => {
    const noteId = uuidParam(req.params.noteId, 'Note');
    const hook = updateMemoryHookSchema.parse(req.body);
    res.json(await leeches.setHook(authOf(req).userId, noteId, hook));
  });

  r.post('/boosters/leeches/:noteId/split', async (req, res) => {
    const noteId = uuidParam(req.params.noteId, 'Note');
    const input = splitNoteSchema.parse(req.body);
    res.status(201).json(await leeches.split(authOf(req).userId, noteId, input));
  });
}
