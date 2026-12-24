import { loadConfig } from './config.js';
import { createDb } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { createLogger } from './lib/logger.js';
import { createApp } from './app.js';
import { createMemoryQueue, createPgBossQueue } from './jobs/queue.js';

const config = loadConfig();
const logger = createLogger(config);
const { db, pool } = createDb(config.DATABASE_URL, (err) =>
  logger.warn({ err }, 'database connection lost'),
);

if (config.RUN_MIGRATIONS) {
  logger.info('running database migrations');
  await runMigrations(db);
}

const jobs = config.JOBS_ENABLED
  ? createPgBossQueue(config.DATABASE_URL, logger)
  : createMemoryQueue();
const { app, jobDefinitions } = createApp({ config, db, logger, jobs });
await jobs.start();
await jobs.register(jobDefinitions);
const server = app.listen(config.PORT, () => {
  logger.info({ port: config.PORT }, `${config.APP_NAME} API listening`);
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  server.close();
  await jobs.stop();
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
