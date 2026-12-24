import type { Router } from 'express';
import type { AppContext } from '../../../context.js';
import { notImplemented } from '../../../lib/http.js';

/** Routes of the "reader" stream (docs/OWNERSHIP.md §8). Replace the stubs; the paths are fixed, more may be added. */
export function addReaderRoutes(r: Router, _ctx: AppContext) {
  r.post('/boosters/reader/analyse', notImplemented('boosters'));
  r.get('/boosters/families', notImplemented('boosters'));
}
