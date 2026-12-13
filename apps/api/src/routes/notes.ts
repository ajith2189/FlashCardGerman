import { Router } from 'express';
import {
  bulkActionSchema,
  createNoteSchema,
  duplicateCheckSchema,
  noteSearchSchema,
  updateNoteSchema,
} from '@gvs/shared';
import { authOf } from '../auth/middleware.js';
import type { AppContext } from '../context.js';
import { uuidParam } from '../lib/http.js';

export function noteRoutes({ requireAuth, services: { notes } }: AppContext) {
  const r = Router();
  r.use('/notes', requireAuth);

  r.get('/notes', async (req, res) => {
    res.json(await notes.list(authOf(req).userId, noteSearchSchema.parse(req.query)));
  });

  r.post('/notes', async (req, res) => {
    const input = createNoteSchema.parse(req.body);
    res.status(201).json(await notes.create(authOf(req).userId, input));
  });

  r.get('/notes/duplicates', async (req, res) => {
    const { lemma } = duplicateCheckSchema.parse(req.query);
    res.json(await notes.duplicates(authOf(req).userId, lemma));
  });

  r.post('/notes/bulk', async (req, res) => {
    res.json(await notes.bulk(authOf(req).userId, bulkActionSchema.parse(req.body)));
  });

  r.get('/notes/:id', async (req, res) => {
    res.json(await notes.get(authOf(req).userId, uuidParam(req.params.id, 'Note')));
  });

  r.patch('/notes/:id', async (req, res) => {
    const patch = updateNoteSchema.parse(req.body);
    res.json(await notes.update(authOf(req).userId, uuidParam(req.params.id, 'Note'), patch));
  });

  r.delete('/notes/:id', async (req, res) => {
    await notes.remove(authOf(req).userId, uuidParam(req.params.id, 'Note'));
    res.status(204).end();
  });

  return r;
}
