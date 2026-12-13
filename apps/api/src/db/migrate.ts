import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Db } from './client.js';

const here = path.dirname(fileURLToPath(import.meta.url));
/** Works from src/db (tsx) and dist/db (compiled): the drizzle folder sits at the package root. */
export const MIGRATIONS_FOLDER = path.resolve(here, '../../drizzle');

export async function runMigrations(db: Db) {
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}
