import type { AudioCandidate } from '@gvs/shared';
import type { SafeFetch } from '../../../security/safe-fetch.js';
import { HttpError } from '../../../lib/errors.js';
import type { RichAudioCandidate } from '../types.js';

export const AUDIO_TYPES = [
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'application/ogg',
  'audio/webm',
  'video/webm',
  'video/ogg',
  'application/octet-stream',
];
export const MAX_AUDIO_BYTES = 3 * 1024 * 1024;

export function richSource(c: AudioCandidate): RichAudioCandidate {
  if (!('source' in c) || typeof (c as RichAudioCandidate).source?.url !== 'string')
    throw new HttpError(400, 'Bad Request', 'Unknown audio candidate.');
  return c as RichAudioCandidate;
}

/** Downloads audio bytes through safeFetch from the given hosts only. */
export async function downloadAudio(
  safeFetch: SafeFetch,
  c: AudioCandidate,
  hosts: string[],
  signal?: { aborted: boolean },
): Promise<{ body: Uint8Array; mime: string }> {
  const res = await safeFetch(richSource(c).source.url, {
    allowedHosts: hosts,
    allowedContentTypes: AUDIO_TYPES,
    maxBytes: MAX_AUDIO_BYTES,
    timeoutMs: 15_000,
    signal: signal as AbortSignal | undefined,
  });
  if (res.status !== 200)
    throw new HttpError(502, 'Bad Gateway', 'The audio source did not return the file.');
  const mime = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  return { body: new Uint8Array(res.body), mime };
}
