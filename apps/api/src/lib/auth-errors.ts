import type { Response } from 'express';
import { isAPIError } from 'better-auth/api';
import { HttpError } from './errors.js';

/** Converts a Better Auth APIError into our problem-details error. */
export function fromAuthError(err: unknown): unknown {
  if (!isAPIError(err)) return err;
  const status = err.statusCode;
  const message = (err.body as { message?: string } | undefined)?.message ?? err.message;
  const title = status === 401 ? 'Unauthorized' : status === 403 ? 'Forbidden' : 'Request failed';
  return new HttpError(status, title, message);
}

/** Copies Set-Cookie headers produced by Better Auth onto the Express response. */
export function forwardSetCookies(headers: Headers, res: Response) {
  const cookies = headers.getSetCookie();
  if (cookies.length > 0) res.append('Set-Cookie', cookies);
}
