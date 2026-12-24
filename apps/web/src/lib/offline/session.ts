/**
 * Who uses this device, and removal of what belongs to someone else. Shared by the page and the service worker.
 */
import { Dexie, type Table } from 'dexie';
import type { Me, UserSettings } from '@gvs/shared';
import { DB_PREFIX, UserDb } from './dexie-store';
import { mediaPath } from './project';
import type { MediaCache } from './types';
import { deleteRecordings, deleteRecordingsExcept } from '../study/recordings';
import { clearPracticeResults } from './practice-results';

export interface Identity {
  key: 'current';
  /** Null after a sign-out that could not reach the server. */
  me: Me | null;
  settings: UserSettings | null;
  /** The sign-out still has to be delivered; until then the old session must not come back to life. */
  signOutPending?: boolean;
}

export const CACHE_PREFIX = 'gvs-media-v1-';
export const mediaCacheName = (userId: string) => CACHE_PREFIX + userId;

class SessionDb extends Dexie {
  identity!: Table<Identity, string>;
  constructor() {
    super('gvs-offline-session');
    this.version(1).stores({ identity: 'key' });
  }
}
let sessionDb: SessionDb | undefined;
const identities = () => (sessionDb ??= new SessionDb()).identity;

export const readIdentity = async (): Promise<Identity | null> =>
  (await identities().get('current')) ?? null;
export const writeIdentity = async (identity: Omit<Identity, 'key'>): Promise<void> =>
  void (await identities().put({ key: 'current', ...identity }));
export const clearIdentity = (): Promise<void> => identities().delete('current');

/**
 * Deletes a user's local data. With `keepUnsent`, answers that never reached the server stay (card ids, ratings and
 * times, no vocabulary) until the same user signs in again or somebody else does.
 */
export async function purgeUser(userId: string, opts: { keepUnsent: boolean }): Promise<void> {
  // The service worker has no localStorage; the page calls this function too.
  if (!opts.keepUnsent && typeof localStorage !== 'undefined')
    clearPracticeResults({ userId }, localStorage);
  await deleteRecordings(userId);
  await caches.delete(mediaCacheName(userId));
  if (!(await Dexie.exists(DB_PREFIX + userId))) return;
  const db = new UserDb(userId);
  const unsent = await db.transaction('rw', db.tables, async () => {
    const count = opts.keepUnsent ? await db.outbox.count() : 0;
    for (const table of db.tables)
      if (count === 0 || (table.name !== 'outbox' && table.name !== 'history')) await table.clear();
    // `before` is needed to restore a card on undo, which is pointless without the cards.
    if (count > 0) await db.history.toCollection().modify({ before: null });
    return count;
  });
  if (unsent > 0) db.close();
  else await db.delete();
}

/** Called for every signed-in user: nobody else's data stays on the device. */
export async function purgeOtherUsers(userId: string): Promise<void> {
  if (typeof localStorage !== 'undefined') clearPracticeResults({ keep: userId }, localStorage);
  await deleteRecordingsExcept(userId);
  const names = await Dexie.getDatabaseNames();
  const others = new Set([
    ...names.filter((n) => n.startsWith(DB_PREFIX)).map((n) => n.slice(DB_PREFIX.length)),
    ...(await caches.keys())
      .filter((n) => n.startsWith(CACHE_PREFIX))
      .map((n) => n.slice(CACHE_PREFIX.length)),
  ]);
  others.delete(userId);
  for (const other of others) await purgeUser(other, { keepUnsent: false });
}

export function createMediaCache(userId: string): MediaCache {
  const open = () => caches.open(mediaCacheName(userId));
  return {
    put: async (assetId, file) =>
      (await open()).put(
        mediaPath(assetId),
        new Response(file, {
          headers: {
            'Content-Type': file.type || 'application/octet-stream',
            'Content-Length': String(file.size),
            'X-Content-Type-Options': 'nosniff',
          },
        }),
      ),
    delete: async (assetId) => void (await (await open()).delete(mediaPath(assetId))),
    clear: async () => void (await caches.delete(mediaCacheName(userId))),
  };
}
