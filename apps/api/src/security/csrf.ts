import type { RequestHandler } from 'express';
import { HttpError } from '../lib/errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence for a same-origin cookie-session API (OWASP CSRF cheat sheet, ADR-004):
 * 1. Fetch Metadata: browsers send `Sec-Fetch-Site`; only `same-origin` (or `none`, a user-typed
 *    navigation) is accepted for state-changing requests.
 * 2. Fallback for browsers without Fetch Metadata: the `Origin` header must match the app origin.
 * Requests with neither header are not browser cross-site requests (e.g. curl) and are allowed;
 * they still need a valid session cookie.
 */
export function csrfProtection(appOrigin: string): RequestHandler {
  const allowedOrigin = new URL(appOrigin).origin;
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const site = req.get('sec-fetch-site');
    if (site !== undefined) {
      if (site === 'same-origin' || site === 'none') return next();
      return next(new HttpError(403, 'Forbidden', 'Cross-site request blocked.'));
    }
    const origin = req.get('origin');
    if (origin !== undefined && origin !== allowedOrigin) {
      return next(new HttpError(403, 'Forbidden', 'Cross-site request blocked.'));
    }
    next();
  };
}

/** State-changing requests with a body must be JSON (blocks form-based CSRF and confusion). */
export const requireJson: RequestHandler = (req, _res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();
  // The one binary upload endpoint (import files). CSRF is still blocked by Fetch Metadata and the session cookie.
  if (req.path === '/imports') return next();
  const length = Number(req.get('content-length') ?? 0);
  const hasBody = length > 0 || req.get('transfer-encoding') !== undefined;
  if (hasBody && !req.is('application/json')) {
    return next(new HttpError(415, 'Unsupported Media Type', 'Send JSON (application/json).'));
  }
  next();
};
