/**
 * Own voice recordings (shadowing) that the user chose to keep. They stay on this device, in one database per user,
 * and are never uploaded. No side effects on import: the service worker may use the delete functions.
 */
import { Dexie, type EntityTable } from 'dexie';

/** Must not start with the prefix of the offline databases, which are cleaned up by another rule. */
export const RECORDINGS_PREFIX = 'gvs-recordings-';

interface RecordingRow {
  /** Note and native recording: another recording of the word is another exercise. */
  id: string;
  mime: string;
  /** Bytes instead of a Blob: older Safari versions lose Blobs stored in IndexedDB. */
  data: ArrayBuffer;
  savedAt: string;
}

class RecordingsDb extends Dexie {
  recordings!: EntityTable<RecordingRow, 'id'>;
  constructor(userId: string) {
    super(RECORDINGS_PREFIX + userId);
    this.version(1).stores({ recordings: 'id' });
  }
}

export const recordingId = (noteId: string, assetId: string) => `${noteId}:${assetId}`;

async function withDb<T>(userId: string, work: (db: RecordingsDb) => Promise<T>): Promise<T> {
  const db = new RecordingsDb(userId);
  try {
    return await work(db);
  } finally {
    db.close(); // an open connection would hold up a deletion
  }
}

export interface RecordingStore {
  load(id: string): Promise<Blob | null>;
  save(id: string, recording: Blob): Promise<void>;
  remove(id: string): Promise<void>;
}

export const recordingStore = (userId: string): RecordingStore => ({
  load: async (id) => {
    if (!(await Dexie.exists(RECORDINGS_PREFIX + userId))) return null;
    const row = await withDb(userId, (db) => db.recordings.get(id));
    return row ? new Blob([row.data], { type: row.mime }) : null;
  },
  save: async (id, recording) => {
    const data = await recording.arrayBuffer();
    await withDb(userId, (db) =>
      db.recordings.put({ id, mime: recording.type, data, savedAt: new Date().toISOString() }),
    );
  },
  remove: (id) => withDb(userId, (db) => db.recordings.delete(id)),
});

export const deleteRecordings = (userId: string): Promise<void> =>
  Dexie.delete(RECORDINGS_PREFIX + userId);

/** Deletes everybody's recordings except this user's; `null` deletes all. */
export async function deleteRecordingsExcept(userId: string | null): Promise<void> {
  const names = await Dexie.getDatabaseNames();
  for (const name of names)
    if (name.startsWith(RECORDINGS_PREFIX) && name !== RECORDINGS_PREFIX + userId)
      await Dexie.delete(name);
}

let watching = false;

/**
 * The service worker announces who is signed in; "nobody" follows every sign-out, the deletion of the account and
 * the end of the session. This covers pages that the worker controls (all but the very first visit).
 */
export function watchSignOut(): void {
  if (watching || typeof navigator === 'undefined' || !navigator.serviceWorker) return;
  watching = true;
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as { type?: string; userId?: string | null } | null;
    if (data?.type !== 'gvs-identity') return;
    deleteRecordingsExcept(data.userId ?? null).catch((err) =>
      console.error('Own recordings could not be deleted', err),
    );
  });
}
