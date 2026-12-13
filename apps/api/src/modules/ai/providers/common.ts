import { z } from 'zod';
import type { AiGenerateInput, AiProvider } from '@gvs/shared';
import { AiProviderError, redactSecrets } from '../errors.js';
import type { SafeFetch } from '../../../security/safe-fetch.js';

export interface ProviderResult<T> {
  data: T;
  model: string;
  /** Total tokens (input + output) over all calls made for this result, including a repair call. */
  tokens?: number;
  usage?: { input: number | null; output: number | null };
}

export interface ProviderOptions {
  apiKey: string | null;
  model: string;
  baseUrl?: string | null;
  timeoutMs: number;
  safeFetch: SafeFetch;
  userAgentHint?: string;
}

export interface RawCompletion {
  text: string;
  model: string;
  input: number | null;
  output: number | null;
}

export type RawCall = (req: {
  system: string;
  prompt: string;
  jsonSchema: Record<string, unknown>;
  signal: AbortSignal;
}) => Promise<RawCompletion>;

export interface ProviderInternals extends AiProvider {
  generate<T>(input: AiGenerateInput<T>): Promise<ProviderResult<T>>;
}

/** JSON Schema for the provider's native structured-output feature. */
export function toJsonSchema(schema: z.ZodType): Record<string, unknown> {
  try {
    const js = z.toJSONSchema(schema, { unrepresentable: 'any', io: 'output' }) as Record<
      string,
      unknown
    >;
    delete js.$schema;
    return js;
  } catch {
    return { type: 'object' };
  }
}

const STRIP_KEYS = new Set([
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'maxItems',
  'uniqueItems',
  'minProperties',
  'maxProperties',
  'format',
  'pattern',
]);

/** Anthropic's structured outputs reject many constraints: drop them (Zod re-validates afterwards). */
export function simplifySchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(simplifySchema);
  if (typeof node !== 'object' || node === null) return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (STRIP_KEYS.has(k)) continue;
    if (k === 'minItems' && typeof v === 'number' && v > 1) continue;
    out[k] =
      k === 'properties' || k === '$defs'
        ? mapValues(v as Record<string, unknown>)
        : simplifySchema(v);
  }
  if (out.type === 'object' && out.properties) out.additionalProperties = false;
  return out;
}
const mapValues = (o: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [k, simplifySchema(v)]));

/** Accepts bare JSON and JSON wrapped in a Markdown fence. */
export function parseJsonText(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return JSON.parse(fenced ? fenced[1]! : trimmed);
}

const sum = (a: number | null, b: number | null) =>
  a === null && b === null ? null : (a ?? 0) + (b ?? 0);

/**
 * Calls the provider, validates the answer with the caller's Zod schema and, on invalid output, makes ONE repair
 * call. Invalid output after the repair is an error: unvalidated model output is never returned.
 */
export async function generateValidated<T>(
  provider: string,
  call: RawCall,
  input: AiGenerateInput<T>,
  jsonSchema: Record<string, unknown>,
  signal: AbortSignal,
): Promise<ProviderResult<T>> {
  let inTok: number | null = null;
  let outTok: number | null = null;
  let prompt = input.prompt;
  let lastProblem = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal.aborted)
      throw new AiProviderError(provider, 'aborted', 'The request was cancelled.');
    const raw = await call({ system: input.system, prompt, jsonSchema, signal });
    inTok = sum(inTok, raw.input);
    outTok = sum(outTok, raw.output);
    const model = raw.model;
    let problem: string;
    try {
      const parsed = input.schema.safeParse(parseJsonText(raw.text));
      if (parsed.success) {
        return {
          data: parsed.data,
          model,
          tokens: inTok === null && outTok === null ? undefined : (inTok ?? 0) + (outTok ?? 0),
          usage: { input: inTok, output: outTok },
        };
      }
      problem = parsed.error.issues
        .slice(0, 8)
        .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
        .join('; ');
    } catch {
      problem = 'the answer was not valid JSON';
    }
    lastProblem = problem;
    prompt =
      `${input.prompt}\n\nYour previous answer was rejected (${problem}). ` +
      `Answer again with ONLY corrected JSON that matches the required schema.`;
  }
  throw new AiProviderError(
    provider,
    'invalid_output',
    `The model returned output that does not match the expected format (${lastProblem}).`,
  );
}

/** Aborts after `timeoutMs` or when the caller's signal aborts. */
export function withTimeout(
  timeoutMs: number,
  external?: { aborted: boolean },
): { signal: AbortSignal; done: () => void } {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new Error('timeout')), timeoutMs);
  let off = () => {};
  if (external && 'addEventListener' in external) {
    const ext = external as unknown as AbortSignal;
    if (ext.aborted) ctl.abort(ext.reason);
    else {
      const onAbort = () => ctl.abort(ext.reason);
      ext.addEventListener('abort', onAbort, { once: true });
      off = () => ext.removeEventListener('abort', onAbort);
    }
  } else if (external?.aborted) ctl.abort();
  return {
    signal: ctl.signal,
    done: () => {
      clearTimeout(timer);
      off();
    },
  };
}

/** Maps any SDK/network error to a safe, classified AiProviderError. */
export function mapError(
  provider: string,
  err: unknown,
  secrets: (string | null)[],
): AiProviderError {
  if (err instanceof AiProviderError) return err;
  const e = err as {
    status?: number;
    name?: string;
    message?: string;
    cause?: { status?: number; name?: string };
  };
  const status = e?.status ?? e?.cause?.status;
  const name = `${e?.name ?? ''} ${e?.cause?.name ?? ''}`;
  const safe = (m: string) => redactSecrets(m, secrets);
  if (
    /abort|timeout/i.test(name) ||
    (typeof status === 'number' && (status === 408 || status === 504))
  )
    return new AiProviderError(provider, 'timeout', `${provider} did not answer in time.`);
  if (status === 401 || status === 403)
    return new AiProviderError(
      provider,
      'auth',
      `${provider} rejected the API key (HTTP ${status}).`,
    );
  if (status === 429)
    return new AiProviderError(
      provider,
      'rate_limit',
      `${provider} rate limit or quota reached (HTTP 429).`,
    );
  if (typeof status === 'number' && status >= 500)
    return new AiProviderError(
      provider,
      'unavailable',
      `${provider} is temporarily unavailable (HTTP ${status}).`,
    );
  if (typeof status === 'number' && status >= 400)
    return new AiProviderError(
      provider,
      'bad_request',
      `${provider} rejected the request (HTTP ${status}): ${safe((e.message ?? '').slice(0, 200))}`,
    );
  return new AiProviderError(provider, 'unavailable', `${provider} could not be reached.`);
}

export { redactSecrets };
