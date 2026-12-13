import { HttpError } from '../../lib/errors.js';

export type AiErrorKind =
  'auth' | 'rate_limit' | 'timeout' | 'unavailable' | 'bad_request' | 'invalid_output' | 'aborted';

/** An error from one provider. The message is already safe to show: it never contains a key. */
export class AiProviderError extends Error {
  constructor(
    public readonly provider: string,
    public readonly kind: AiErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'AiProviderError';
  }
}

export interface AiAttempt {
  provider: string;
  outcome: AiErrorKind | 'limit' | 'ok';
}

/** No enabled provider with a usable key/base URL exists. The pipeline degrades to dictionary-only drafts. */
export class AiNotConfiguredError extends HttpError {
  constructor() {
    super(503, 'AI not configured', 'No AI provider is enabled and configured.', 'about:blank', {
      code: 'ai_not_configured',
    });
  }
}

/** Every usable provider reached the per-user daily limit. */
export class AiLimitExceededError extends HttpError {
  constructor(public readonly attempts: AiAttempt[]) {
    super(
      429,
      'Daily AI limit reached',
      'You reached the daily limit for AI generation.',
      'about:blank',
      {
        code: 'ai_limit_reached',
      },
    );
  }
}

/** All providers failed. `attempts` lists provider ids and error kinds only (no messages, no keys). */
export class AiGenerationFailedError extends HttpError {
  constructor(
    public readonly attempts: AiAttempt[],
    public readonly lastMessage: string,
  ) {
    super(502, 'AI generation failed', lastMessage, 'about:blank', {
      code: 'ai_failed',
      attempts,
    });
  }
}

const PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z_-]{16,}/g,
  /sk-[A-Za-z0-9_-]{12,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /([?&](?:key|api_key|apikey)=)[^&\s"']+/gi,
  /(x-goog-api-key|x-api-key|authorization)["']?\s*[:=]\s*["']?[^\s"',}]+/gi,
];

/** Removes known secrets and anything that looks like an API key from text that may be logged or returned. */
export function redactSecrets(text: string, secrets: (string | null | undefined)[] = []): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 4) out = out.split(s).join('[redacted]');
  }
  for (const p of PATTERNS)
    out = out.replace(p, (m, g1) =>
      typeof g1 === 'string' && /^[?&]/.test(g1) ? `${g1}[redacted]` : '[redacted]',
    );
  return out;
}
