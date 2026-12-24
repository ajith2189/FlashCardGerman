import pg from 'pg';
import { beforeAll } from 'vitest';

/** Every test file starts with an empty database: the order of the files changes from run to run. */
beforeAll(async () => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query<{ tables: string | null }>(
      `select string_agg(format('%I.%I', schemaname, tablename), ', ') as tables
       from pg_tables where schemaname = 'public'`,
    );
    if (rows[0]?.tables) await client.query(`truncate ${rows[0].tables} cascade`);
  } finally {
    await client.end();
  }
});
