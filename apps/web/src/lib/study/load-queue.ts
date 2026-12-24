import type { StudyQueue, UserSettings } from '@gvs/shared';
import { ApiError } from '../api';
import type { OfflineEngine } from '../offline/engine';
import type { UnavailableMedia } from '../offline/project';
import { fetchStudyQueue } from './queue-api';

export interface LoadedQueue extends StudyQueue {
  /** Media that would not work without a connection. */
  unavailable: Record<string, UnavailableMedia>;
  source: 'server' | 'device';
}

export const NOT_DOWNLOADED =
  'You are offline and this deck is not stored on this device. Download it under Settings, Offline, when you have a connection.';

const SERVER_TIMEOUT_MS = 8000;

function withTimeout<T>(work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new TypeError('Timed out')), SERVER_TIMEOUT_MS);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

const unreachable = (err: unknown) =>
  !(err instanceof ApiError) || err.status >= 500 || err.status === 429;

/**
 * The server's queue when it can be reached (after sending what is waiting, so answered cards do not come back),
 * otherwise the one built from downloaded decks.
 */
export async function loadStudyQueue(
  engine: OfflineEngine | null,
  deckId: string | undefined,
  settings: UserSettings,
  limit = 50,
): Promise<LoadedQueue> {
  if (!engine) {
    return { ...(await fetchStudyQueue(deckId, limit)), unavailable: {}, source: 'server' };
  }
  engine.configure(settings);
  let failure: unknown = null;
  if (navigator.onLine) {
    try {
      const queue = await withTimeout(engine.flush().then(() => fetchStudyQueue(deckId, limit)));
      return { ...(await engine.withLocalMedia(queue)), source: 'server' };
    } catch (err) {
      if (!unreachable(err)) throw err;
      failure = err;
      if (!(err instanceof ApiError)) engine.reportUnreachable();
    }
  }
  const local = await engine.offlineQueue(deckId, settings);
  if (local) return { ...local, source: 'device' };
  throw failure instanceof ApiError ? failure : new Error(NOT_DOWNLOADED);
}
