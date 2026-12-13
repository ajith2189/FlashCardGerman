import type { Router } from 'express';
import type { AppContext } from '../context.js';
import type { JobDefinition } from '../jobs/queue.js';

/**
 * A feature module: one folder under src/modules/, owned by exactly one stream (docs/OWNERSHIP.md).
 * The module's own files are free to change; only `modules/index.ts` (registration) is shared.
 */
export interface ApiModule {
  name: string;
  /** Mounted at /api. Use ctx.requireAuth / ctx.requireAdmin inside. */
  router: Router;
  jobs?: JobDefinition[];
}
export type ModuleFactory = (ctx: AppContext) => ApiModule;
