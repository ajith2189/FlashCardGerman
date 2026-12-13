import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import type { Problem } from '@gvs/shared';
import type { Logger } from './logger.js';

/** An error that maps directly to an RFC 9457 problem response. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly title: string,
    public readonly detail?: string,
    public readonly type = 'about:blank',
    /** Extra problem members, e.g. the current resource on a 409. */
    public readonly extensions?: Record<string, unknown>,
  ) {
    super(detail ?? title);
  }
}

export const notFound = (what = 'Resource') =>
  new HttpError(404, 'Not Found', `${what} not found.`);
export const badRequest = (detail: string) => new HttpError(400, 'Bad Request', detail);
export const forbidden = (detail = 'You do not have access to this resource.') =>
  new HttpError(403, 'Forbidden', detail);
export const unauthorized = () => new HttpError(401, 'Unauthorized', 'Please sign in.');

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new HttpError(404, 'Not Found', 'No such endpoint.'));
};

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err, req, res, _next) => {
    let problem: Problem;
    if (err instanceof ZodError) {
      problem = {
        type: 'about:blank',
        title: 'Validation failed',
        status: 400,
        errors: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      };
    } else if (err instanceof HttpError) {
      problem = {
        ...err.extensions,
        type: err.type,
        title: err.title,
        status: err.status,
        detail: err.detail,
      };
    } else if (isBodyParserError(err)) {
      problem = {
        type: 'about:blank',
        title: 'Bad Request',
        status: err.status,
        detail: err.message,
      };
    } else {
      logger.error({ err, path: req.path }, 'unhandled error');
      problem = { type: 'about:blank', title: 'Internal Server Error', status: 500 };
    }
    res.status(problem.status).type('application/problem+json').json(problem);
  };
}

function isBodyParserError(err: unknown): err is { status: number; message: string } {
  return (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    'status' in err &&
    typeof (err as { status: unknown }).status === 'number' &&
    (err as { status: number }).status < 500
  );
}
