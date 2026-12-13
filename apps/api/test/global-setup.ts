import pg from 'pg';
import { createDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';

/** Recreates the test database and applies all migrations once per test run. */
export default async function setup() {
  const url = new URL(
    process.env.TEST_DATABASE_URL ?? 'postgres://gvs:gvs@localhost:5432/gvs_test',
  );
  const dbName = url.pathname.slice(1);
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  await client.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
  await client.query(`CREATE DATABASE "${dbName}"`);
  await client.end();

  const { db, pool } = createDb(url.toString());
  await runMigrations(db);
  await pool.end();
}
