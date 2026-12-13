import type { RequestHandler } from 'express';
import { z } from 'zod';
import { HttpError, notFound } from './errors.js';

const uuid = z.uuid();

/** A route parameter that must be a UUID; anything else is simply "not found". */
export function uuidParam(value: unknown, what = 'Resource'): string {
  const parsed = uuid.safeParse(value);
  if (!parsed.success) throw notFound(what);
  return parsed.data;
}

/** Placeholder handler for an endpoint whose stream has not been built yet. */
export const notImplemented =
  (module: string): RequestHandler =>
  () => {
    throw new HttpError(501, 'Not Implemented', `The "${module}" feature is not available yet.`);
  };
