import { z } from 'zod';
import { notFound } from './errors.js';

const uuid = z.uuid();

/** A route parameter that must be a UUID; anything else is simply "not found". */
export function uuidParam(value: unknown, what = 'Resource'): string {
  const parsed = uuid.safeParse(value);
  if (!parsed.success) throw notFound(what);
  return parsed.data;
}
