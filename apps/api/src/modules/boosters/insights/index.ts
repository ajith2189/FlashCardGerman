import type { Router } from 'express';
import type { AppContext } from '../../../context.js';
import { notImplemented } from '../../../lib/http.js';

/** Routes of the "insights" stream (docs/OWNERSHIP.md §8). Replace the stubs; the paths are fixed, more may be added. */
export function addInsightRoutes(r: Router, _ctx: AppContext) {
  r.get('/boosters/weekly-report', notImplemented('boosters'));
}
