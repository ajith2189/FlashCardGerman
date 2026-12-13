import { pino } from 'pino';
import type { Config } from '../config.js';

/** Paths that must never reach the logs (secrets, credentials, cookies). */
export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  '*.password',
  '*.currentPassword',
  '*.newPassword',
  '*.apiKey',
  '*.api_key',
  '*.token',
  '*.code',
];

export function createLogger(config: Pick<Config, 'LOG_LEVEL' | 'NODE_ENV'>) {
  return pino({
    level: config.NODE_ENV === 'test' ? (process.env.TEST_LOG_LEVEL ?? 'silent') : config.LOG_LEVEL,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    ...(config.NODE_ENV === 'development'
      ? { transport: { target: 'pino-pretty', options: { singleLine: true } } }
      : {}),
  });
}

export type Logger = ReturnType<typeof createLogger>;
