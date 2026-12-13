import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type {
  SafeFetch,
  SafeFetchOptions,
  SafeFetchResponse,
} from '../../src/security/safe-fetch.js';

export const fixture = <T = unknown>(name: string): T =>
  JSON.parse(
    readFileSync(fileURLToPath(new URL(`../fixtures/ai/${name}`, import.meta.url)), 'utf8'),
  ) as T;

/** The card shape used in the recorded responses. */
export const cardSchema = z.object({
  german: z.string(),
  english: z.string(),
  article: z.enum(['der', 'die', 'das']).nullable().optional(),
});

export const TEST_KEY = 'test-secret-key-0123456789abcdef';

export interface RecordedCall {
  url: string;
  opts: SafeFetchOptions;
}

export type Reply = { status?: number; json?: unknown; text?: string; contentType?: string };

/** A safeFetch stand-in that answers from recorded fixtures and records every request. */
export function fakeSafeFetch(handler: (call: RecordedCall) => Reply | Promise<Reply>) {
  const calls: RecordedCall[] = [];
  const fn = (async (url: string, opts: SafeFetchOptions): Promise<SafeFetchResponse> => {
    const call = { url, opts };
    calls.push(call);
    const reply = await handler(call);
    const body = Buffer.from(reply.text ?? JSON.stringify(reply.json ?? {}), 'utf8');
    return {
      status: reply.status ?? 200,
      headers: new Headers({ 'content-type': reply.contentType ?? 'application/json' }),
      body,
      text: () => body.toString('utf8'),
      json: <T>() => JSON.parse(body.toString('utf8')) as T,
    };
  }) as SafeFetch;
  return Object.assign(fn, { calls });
}
