import { loadConfig } from './config.js';
import { createDb } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { createLogger } from './lib/logger.js';
import { createApp } from './app.js';

const config = loadConfig();
const logger = createLogger(config);
const { db, pool } = createDb(config.DATABASE_URL);

if (config.RUN_MIGRATIONS) {
  logger.info('running database migrations');
  await runMigrations(db);
}

const { app } = createApp({ config, db, logger });
const server = app.listen(config.PORT, () => {
  logger.info({ port: config.PORT }, `${config.APP_NAME} API listening`);
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'shutting down');
  server.close();
  await pool.end();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
