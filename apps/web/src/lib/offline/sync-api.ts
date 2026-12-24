import type { Problem, StudyQueue, SyncPullResult, SyncPush, SyncPushResult } from '@gvs/shared';
import { ApiError } from '../api';
import { mediaPath } from './project';

/** The request never reached the server (or no answer came back). */
export class NetworkError extends Error {
  constructor() {
    super('The server cannot be reached.');
  }
}

export interface SyncApi {
  push(events: SyncPush['events']): Promise<SyncPushResult>;
  pull(cursor: string | undefined): Promise<SyncPullResult>;
  remaining(): Promise<StudyQueue['remaining']>;
  /** Resolves for every HTTP status; rejects only without a connection. */
  media(assetId: string): Promise<Response>;
}

const TIMEOUT_MS = 30_000;

/** Every request names the user it syncs for, so a changed session can never receive another user's queue. */
export function createSyncApi(
  userId: string,
  fetchImpl: typeof fetch = (...a) => fetch(...a),
): SyncApi {
  async function request(path: string, init: RequestInit = {}): Promise<Response> {
    try {
      return await fetchImpl(path, {
        credentials: 'same-origin',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        ...init,
        headers: { Accept: 'application/json', 'X-Gvs-User': userId, ...init.headers },
      });
    } catch {
      throw new NetworkError();
    }
  }
  async function json<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await request(path, init);
    const body: unknown = await res.json().catch(() => undefined);
    if (!res.ok) throw new ApiError(res.status, (body ?? {}) as Partial<Problem>);
    if (body === undefined) throw new NetworkError(); // cut off, or a captive portal's page
    return body as T;
  }
  return {
    push: (events) =>
      json('/api/sync/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events }),
      }),
    pull: (cursor) =>
      json(`/api/sync/pull?limit=500${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`),
    remaining: async () => (await json<StudyQueue>('/api/study/queue?limit=1')).remaining,
    // `reload` tells the service worker to ask the server instead of the device's own copy
    media: (assetId) =>
      request(mediaPath(assetId), { cache: 'reload', headers: { Accept: '*/*' } }),
  };
}
