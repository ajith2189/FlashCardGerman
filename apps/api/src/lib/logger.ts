import { pino, stdSerializers } from 'pino';
import type { LoggerOptions } from 'pino';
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

/** Some libraries hang their whole state on an error, such as the database connection. */
const withoutObjects = (e: object) =>
  Object.fromEntries(Object.entries(e).filter(([, v]) => v === null || typeof v !== 'object'));

/**
 * Failed queries carry their parameters (in the message, the stack and `params`), and Postgres errors may quote a value
 * in `message`, `detail` or `where`. Those are the users' words and e-mail addresses, so only the statement, the error
 * code and the place in the code are logged.
 */
export function serializeError(err: unknown): unknown {
  if (!(err instanceof Error)) return stdSerializers.err(err as Error);
  const cause = err.cause === undefined || err.cause === err ? undefined : err.cause;
  const e = err as Error & Record<string, unknown>;
  const failedQuery = typeof e.query === 'string' && 'params' in e;
  const fromPostgres = typeof e.severity === 'string' && typeof e.code === 'string';
  if (!failedQuery && !fromPostgres) {
    if (!(cause instanceof Error)) return withoutObjects(stdSerializers.err(err));
    // The standard serialiser would join the messages and stacks of all causes into one text.
    const { cause: _cause, ...rest } = stdSerializers.errWithCause(err);
    return {
      ...withoutObjects(rest),
      message: err.message,
      stack: err.stack,
      cause: serializeError(cause),
    };
  }
  return {
    type: err.name,
    message: failedQuery ? `Failed query: ${String(e.query)}` : 'Database error',
    stack: err.stack
      ?.split('\n')
      .filter((line) => /^\s+at .+:\d+:\d+\)?$/.test(line))
      .join('\n'),
    ...Object.fromEntries(
      ['code', 'severity', 'schema', 'table', 'column', 'constraint', 'routine']
        .filter((k) => typeof e[k] === 'string')
        .map((k) => [k, e[k]]),
    ),
    ...(cause === undefined ? {} : { cause: serializeError(cause) }),
  };
}

/** Method and path only: the query can hold search words, and the path of a share link holds its secret. */
export function serializeRequest(req: { id?: unknown; method?: string; url?: string }) {
  return {
    id: req.id,
    method: req.method,
    url: req.url?.replace(/\?.*$/s, '').replace(/(\/share-links\/)[^/]+/, '$1[token]'),
  };
}

/** Every logger uses these, so that no error reaches the log with a user's words in it. */
export const errorLogging: Pick<LoggerOptions, 'serializers' | 'hooks'> = {
  serializers: { err: serializeError },
  hooks: {
    logMethod(args, method) {
      // Without a text of its own, pino would use the unfiltered message of the error.
      const [first, text] = args as unknown[];
      const err = first instanceof Error ? first : (first as { err?: unknown } | null)?.err;
      if (err instanceof Error && text === undefined)
        method.apply(this, [first instanceof Error ? { err } : first, 'error'] as never);
      else method.apply(this, args);
    },
  },
};

export function createLogger(config: Pick<Config, 'LOG_LEVEL' | 'NODE_ENV'>) {
  return pino({
    level: config.NODE_ENV === 'test' ? (process.env.TEST_LOG_LEVEL ?? 'silent') : config.LOG_LEVEL,
    ...errorLogging,
    redact: { paths: REDACT_PATHS, censor: '[redacted]' },
    ...(config.NODE_ENV === 'development'
      ? { transport: { target: 'pino-pretty', options: { singleLine: true } } }
      : {}),
  });
}

export type Logger = ReturnType<typeof createLogger>;
