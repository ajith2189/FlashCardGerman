import type { Router } from 'express';
import type { AppContext } from '../../../context.js';
import { notImplemented } from '../../../lib/http.js';

/** Routes of the "practice" stream (docs/OWNERSHIP.md §8). Replace the stubs; the paths are fixed, more may be added. */
export function addPracticeRoutes(r: Router, _ctx: AppContext) {
  r.get('/boosters/article-quiz', notImplemented('boosters'));
  r.get('/boosters/gender-mastery', notImplemented('boosters'));
  r.get('/boosters/listening', notImplemented('boosters'));
  r.get('/boosters/confusables', notImplemented('boosters'));
  r.put('/boosters/confusables', notImplemented('boosters'));
}
