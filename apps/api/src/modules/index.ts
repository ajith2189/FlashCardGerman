import type { ModuleFactory } from './types.js';
import { createStudyModule } from './study/index.js';
import { createLexiconModule } from './lexicon/index.js';
import { createAiModule } from './ai/index.js';
import { createMediaModule } from './media/index.js';
import { createGenerationModule } from './generation/index.js';
import { createSyncModule } from './sync/index.js';
import { createStatsModule } from './stats/index.js';
import { createImportsModule } from './imports/index.js';
import { createBoostersModule } from './boosters/index.js';

/**
 * SHARED file (docs/OWNERSHIP.md): the registry of feature modules. Workers must not edit it.
 * Every module is already registered with stub endpoints that answer 501 until implemented.
 */
export const moduleFactories: ModuleFactory[] = [
  createStudyModule,
  createLexiconModule,
  createAiModule,
  createMediaModule,
  createGenerationModule,
  createSyncModule,
  createStatsModule,
  createImportsModule,
  createBoostersModule,
];
