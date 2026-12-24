import type { Router } from 'express';
import type { AppContext } from '../../../context.js';
import { notImplemented } from '../../../lib/http.js';

/** Routes of the "cards" stream (docs/OWNERSHIP.md §8). Replace the stubs; the paths are fixed, more may be added. */
export function addCardRoutes(r: Router, _ctx: AppContext) {
  r.get('/boosters/cloze', notImplemented('boosters'));
  r.post('/boosters/cloze', notImplemented('boosters'));
  r.delete('/boosters/cloze/:cardId', notImplemented('boosters'));
  r.get('/boosters/conjugation/:noteId', notImplemented('boosters'));
  r.get('/boosters/leeches', notImplemented('boosters'));
  r.post('/boosters/leeches/:noteId/hook-suggestion', notImplemented('boosters'));
  r.put('/boosters/notes/:noteId/memory-hook', notImplemented('boosters'));
  r.post('/boosters/leeches/:noteId/split', notImplemented('boosters'));
}
