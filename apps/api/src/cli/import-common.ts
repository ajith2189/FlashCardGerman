import { parseArgs } from 'node:util';
import { createDb } from '../db/client.js';
import { runMigrations } from '../db/migrate.js';

/** Shared plumbing of the import CLIs: parse arguments, connect, run, print stats, close. */
export async function runCli<T extends Record<string, number>>(
  usage: string,
  options: NonNullable<Parameters<typeof parseArgs>[0]>['options'],
  run: (
    args: Record<string, string | boolean | undefined>,
    ctx: { db: ReturnType<typeof createDb>['db']; positionals: string[] },
  ) => Promise<T>,
): Promise<void> {
  const { values, positionals } = parseArgs({
    options: { ...options, help: { type: 'boolean' } },
    allowPositionals: true,
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  // Only the database is needed (no auth secret or encryption key).
  const { db, pool } = createDb(
    process.env.DATABASE_URL ?? 'postgres://gvs:gvs@localhost:5432/gvs',
  );
  try {
    await runMigrations(db);
    const started = Date.now();
    const stats = await run(values as Record<string, string | boolean | undefined>, {
      db,
      positionals,
    });
    console.log(
      JSON.stringify(
        { ok: true, seconds: Math.round((Date.now() - started) / 1000), stats },
        null,
        2,
      ),
    );
  } catch (err) {
    console.error(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

export const progressPrinter = () => {
  let lastPrint = 0;
  return (p: { phase: string; lines: number; stats: Record<string, number> }) => {
    if (Date.now() - lastPrint < 2000) return;
    lastPrint = Date.now();
    console.error(`[${p.phase}] ${JSON.stringify(p.stats)}`);
  };
};
