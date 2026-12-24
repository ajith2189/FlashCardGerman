import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

export function createDb(databaseUrl: string, onConnectionLost: (err: Error) => void = () => {}) {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 10 });
  // Postgres was restarted or updated while a connection was idle. The pool opens a new one when it is needed;
  // without a listener Node would end the whole process.
  pool.on('error', onConnectionLost);
  const db = drizzle(pool, { schema, casing: 'snake_case' });
  return { db, pool };
}

export type Db = ReturnType<typeof createDb>['db'];
export { schema };
