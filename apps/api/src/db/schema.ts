/**
 * Database schema barrel (Drizzle). One file per domain under ./schema/.
 * This is a SHARED file (see docs/OWNERSHIP.md): workers must not edit it or the files it exports.
 */
export * from './schema/accounts.js';
export * from './schema/content.js';
export * from './schema/media.js';
export * from './schema/study.js';
export * from './schema/lexicon.js';
export * from './schema/ai.js';
export * from './schema/insights.js';
export * from './schema/imports.js';
