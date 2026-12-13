import { createHmac, timingSafeEqual } from 'node:crypto';
import { notFound } from '../../lib/errors.js';
import type { RichAudioCandidate, RichImageCandidate } from './types.js';

export type CandidatePayload =
  | { t: 'audio'; c: Omit<RichAudioCandidate, 'candidateId' | 'previewUrl'> }
  | { t: 'image'; c: Omit<RichImageCandidate, 'candidateId'> };

const TTL_MS = 60 * 60_000;
const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/**
 * Candidate ids are stateless signed tokens: HMAC-SHA256 over the whole candidate (including the source URL and
 * the licence data), bound to the user and an expiry. A client can only attach what a provider offered it.
 */
export function createCandidateSigner(secret: string) {
  const key = createHmac('sha256', secret).update('gvs-media-candidate-v1').digest();
  const mac = (body: string) => createHmac('sha256', key).update(body).digest();

  return {
    sign(payload: CandidatePayload, userId: string, now = Date.now()): string {
      const body = b64(JSON.stringify({ p: payload, u: userId, e: now + TTL_MS }));
      return `${body}.${b64(mac(body))}`;
    },
    /** Throws 404 for anything forged, expired, foreign or malformed. */
    verify(token: string, userId: string, now = Date.now()): CandidatePayload {
      const [body, sig, extra] = token.split('.');
      if (!body || !sig || extra !== undefined) throw notFound('Candidate');
      const given = Buffer.from(sig, 'base64url');
      const expected = mac(body);
      if (given.length !== expected.length || !timingSafeEqual(given, expected))
        throw notFound('Candidate');
      let parsed: { p: CandidatePayload; u: string; e: number };
      try {
        parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      } catch {
        throw notFound('Candidate');
      }
      if (parsed.u !== userId || parsed.e < now) throw notFound('Candidate');
      return parsed.p;
    },
  };
}
export type CandidateSigner = ReturnType<typeof createCandidateSigner>;
