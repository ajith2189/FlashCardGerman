import { defaultUserSettings } from '@gvs/shared';
import type { ReviewResult, StudyQueue, SyncPush, UserSettings } from '@gvs/shared';
import { schedulerFor } from '@gvs/study';
import { ApiError } from '../api';
import type { StudyEvent } from '../study/review-sender';
import { mayStore } from './media-policy';
import {
  applyEvents,
  assetIdsOf,
  buildOfflineQueue,
  mediaPath,
  memoryOf,
  unavailableMedia,
  type OfflineQueue,
  type UnavailableMedia,
} from './project';
import { NetworkError, type SyncApi } from './sync-api';
import type {
  CardMemory,
  FileRow,
  Issue,
  MediaCache,
  OfflineStore,
  OutboxRow,
  StoreSummary,
} from './types';

export type SyncError =
  /** No connection, or the server does not answer. Retried. */
  | 'offline'
  /** The session has ended. The queue waits for the same user. */
  | 'signed_out'
  /** Someone else is signed in in this browser now. */
  | 'different_user'
  /** The server answered with an error. Retried. */
  | 'server'
  /** The device has no room left for media. */
  | 'storage';

class StorageFullError extends Error {}

export interface SyncStatus extends StoreSummary {
  online: boolean;
  syncing: boolean;
  /** Media files still to be fetched in the running download. */
  mediaLeft: number;
  error: SyncError | null;
  loaded: boolean;
}

export interface DeckOverview {
  id: string;
  name: string;
  downloaded: boolean;
  ready: boolean;
  cards: number;
  due: number;
  fresh: number;
  stored: number;
  bytes: number;
  /** Files that will not work offline because of their licence. */
  blocked: number;
  /** Files that are allowed but not stored yet. */
  missing: number;
}

export interface EngineDeps {
  userId: string;
  store: OfflineStore;
  api: SyncApi;
  media: MediaCache;
  now?: () => Date;
  isOnline?: () => boolean;
  /** Runs one task at a time across all tabs of this user. */
  lock?: <T>(task: () => Promise<T>) => Promise<T>;
  backoffMs?: (attempt: number) => number;
  sleep?: (ms: number) => Promise<void>;
}

const BATCH = 100;
const HISTORY_DAYS = 3;

/**
 * Offline core of one signed-in user. Every answer is written to the device first and then sent; the server is
 * the authority for schedules (docs/worklogs/offline.md). Sync runs in the foreground only, because iOS has no
 * Background Sync: at start, when the connection returns, when the app becomes visible and after every answer.
 */
export class OfflineEngine {
  readonly userId: string;
  private readonly d: Required<EngineDeps>;
  private status: SyncStatus = {
    pending: 0,
    issues: [],
    downloads: [],
    files: [],
    meta: {},
    online: true,
    syncing: false,
    mediaLeft: 0,
    error: null,
    loaded: false,
  };
  private listeners = new Set<() => void>();
  private pushing: Promise<void> | null = null;
  private pushAgain = false;
  private syncing: Promise<void> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private attempts = 0;
  private stopFns: Array<() => void> = [];
  private schedule: Parameters<typeof schedulerFor>[0] = defaultUserSettings;
  private stopped = false;

  constructor(deps: EngineDeps) {
    this.userId = deps.userId;
    this.d = {
      now: () => new Date(),
      isOnline: () => navigator.onLine,
      lock: (task) => task(),
      backoffMs: (n) => Math.min(60_000, 2000 * 2 ** n),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      ...deps,
    };
    this.status.online = this.d.isOnline();
  }

  // ---- status -----------------------------------------------------------------------------------

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getStatus = (): SyncStatus => this.status;

  private set(patch: Partial<SyncStatus>) {
    this.status = { ...this.status, ...patch };
    for (const l of this.listeners) l();
  }

  // ---- lifecycle --------------------------------------------------------------------------------

  start() {
    if (this.stopFns.length > 0) return;
    this.stopFns.push(this.d.store.watch((s) => this.set({ ...s, loaded: true })));
    const onOnline = () => {
      this.attempts = 0;
      this.set({ online: true });
      void this.sync();
    };
    const onOffline = () => this.set({ online: false });
    const onVisible = () => {
      if (document.visibilityState === 'visible') void this.sync();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisible);
    this.stopFns.push(
      () => window.removeEventListener('online', onOnline),
      () => window.removeEventListener('offline', onOffline),
      () => document.removeEventListener('visibilitychange', onVisible),
    );
    void this.sync();
  }

  /** Final: a signed-out user's engine is never started again. */
  stop() {
    this.stopped = true;
    for (const f of this.stopFns.splice(0)) f();
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.d.store.close();
  }

  /** The user's settings that change how answers are scheduled locally. Call before studying. */
  configure(settings: Parameters<typeof schedulerFor>[0]) {
    this.schedule = settings;
  }

  private scheduler() {
    return schedulerFor(this.schedule);
  }

  // ---- answers ----------------------------------------------------------------------------------

  /** Resolves once the answer is safely on the device. Sending it happens in the background. */
  async enqueue(event: StudyEvent): Promise<Pick<ReviewResult, 'duplicate'>> {
    const { store } = this.d;
    if (event.type === 'review') {
      const { card } = await store.cardContext(event.body.cardId);
      const before = card
        ? await this.project(
            memoryOf(card),
            (await store.outbox()).filter((e) => e.cardId === card.id),
          )
        : null;
      await store.addEvent(event, event.body.cardId, before);
    } else {
      const target = await store.history(event.body.undoesClientReviewId);
      await store.addEvent(event, target?.cardId ?? null, null);
    }
    void this.flush();
    return { duplicate: false };
  }

  private async project(start: CardMemory, events: OutboxRow[]): Promise<CardMemory> {
    if (events.length === 0) return start;
    const targets = events.flatMap((e) =>
      e.event.type === 'undo' ? [e.event.body.undoesClientReviewId] : [],
    );
    const before = new Map(
      await Promise.all(
        targets.map(async (id) => [id, (await this.d.store.history(id))?.before ?? null] as const),
      ),
    );
    return applyEvents(await this.scheduler(), start, events, (id) => before.get(id) ?? null);
  }

  /** Sends all waiting answers in order. Never rejects; see `status.error`. */
  flush(): Promise<void> {
    this.pushAgain = true;
    this.pushing ??= this.runPush();
    return this.pushing;
  }

  private async runPush(): Promise<void> {
    try {
      while (this.pushAgain) {
        this.pushAgain = false;
        await this.d.lock(() => this.pushAll());
      }
    } catch (err) {
      this.fail(err);
    } finally {
      this.pushing = null;
    }
  }

  private async pushAll(): Promise<void> {
    let size = BATCH;
    for (;;) {
      const batch = await this.d.store.outbox(size);
      if (batch.length === 0) return;
      if (!this.d.isOnline()) throw new NetworkError();
      try {
        const res = await this.d.api.push(batch.map((r) => toPushEvent(r.event)));
        const refused = new Map(res.rejected.map((r) => [r.clientReviewId, r.reason]));
        const known = new Set([...res.applied, ...res.duplicates, ...refused.keys()]);
        // Never drop an answer the server did not mention.
        if (batch.some((r) => !known.has(r.id))) throw new ApiError(502, {});
        await this.settle(batch, refused);
        this.recovered();
      } catch (err) {
        const invalid = err instanceof ApiError && [400, 413, 422].includes(err.status);
        if (!invalid) throw err;
        // One malformed event must not hold back the others: find it by sending them one at a time.
        if (batch.length === 1) await this.settle(batch, new Map([[batch[0]!.id, 'invalid']]));
        else size = 1;
      }
    }
  }

  private async settle(batch: OutboxRow[], refused: Map<string, string>): Promise<void> {
    const { store } = this.d;
    const accepted = new Map<string, OutboxRow[]>();
    const issues: Issue[] = [];
    for (const row of batch) {
      const reason = refused.get(row.id);
      if (reason === undefined) {
        if (row.cardId) accepted.set(row.cardId, [...(accepted.get(row.cardId) ?? []), row]);
        continue;
      }
      // Undoing an answer that was refused as well: the user got what they wanted.
      const target = row.event.type === 'undo' ? row.event.body.undoesClientReviewId : null;
      if (
        target &&
        reason === 'review_not_found' &&
        (refused.has(target) || this.status.issues.some((i) => i.id === target))
      )
        continue;
      const label = row.cardId ? (await store.cardContext(row.cardId)).note?.german : null;
      issues.push({ id: row.id, reason, label: label ?? null, at: this.d.now().toISOString() });
    }
    const memories: Array<{ cardId: string; memory: CardMemory }> = [];
    for (const [cardId, rows] of accepted) {
      const { card } = await store.cardContext(cardId);
      if (card) memories.push({ cardId, memory: await this.project(memoryOf(card), rows) });
    }
    await store.settle({ seqs: batch.map((r) => r.seq), memories, issues });
  }

  /** Another request found out that the server does not answer: show it, and look for it again. */
  reportUnreachable() {
    if (this.status.error !== 'offline') this.fail(new NetworkError());
  }

  private recovered() {
    this.attempts = 0;
    if (this.status.error || !this.status.online) this.set({ error: null, online: true });
  }

  private fail(err: unknown) {
    if (this.stopped) return; // its storage was closed under a running request
    const status = err instanceof ApiError ? err.status : 0;
    const error: SyncError =
      err instanceof StorageFullError
        ? 'storage'
        : err instanceof NetworkError || [502, 503, 504].includes(status)
          ? 'offline'
          : status === 401
            ? 'signed_out'
            : status === 409
              ? 'different_user'
              : 'server';
    if (error === 'server') console.error('Sync failed', err);
    this.set({ error, online: error !== 'offline' });
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    if (error === 'offline' || error === 'server') {
      this.retry = setTimeout(() => void this.sync(), this.d.backoffMs(this.attempts++));
    }
  }

  // ---- download ---------------------------------------------------------------------------------

  /** Upload first, then download changes and media. Never rejects; see `status.error`. */
  sync(): Promise<void> {
    this.syncing ??= this.runSync().finally(() => {
      this.syncing = null;
      this.set({ syncing: false, mediaLeft: 0 });
    });
    return this.syncing;
  }

  private async runSync(): Promise<void> {
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.set({ syncing: true });
    await this.flush();
    const { store, api } = this.d;
    try {
      if ((await store.outbox(1)).length > 0) return; // the upload failed and has scheduled a retry
      if (!this.d.isOnline()) throw new NetworkError();
      const { downloads } = await store.snapshot();
      if (downloads.length > 0) {
        await this.pullAll();
        await this.syncMedia();
      }
      const at = this.d.now();
      const remaining = await api.remaining();
      await store.setMeta({
        allowance: { at: at.toISOString(), remaining },
        lastSyncAt: this.d.now().toISOString(),
      });
      await store.trimHistory(new Date(at.getTime() - HISTORY_DAYS * 86_400_000).toISOString());
      this.recovered();
    } catch (err) {
      this.fail(err);
    }
  }

  private async pullAll(): Promise<void> {
    const { store, api, now } = this.d;
    let reset = false;
    for (let more = true; more;) {
      // Reading a page and storing it is one locked step: an answer confirmed in between would be overwritten.
      more = await this.d.lock(async () => {
        const cursor = reset ? undefined : (await store.snapshot()).meta.cursor;
        try {
          const page = await api.pull(cursor);
          await store.applyPull(page, {
            reset: cursor === undefined,
            now: now().toISOString(),
          });
          reset = false;
          return page.hasMore;
        } catch (err) {
          if (!(err instanceof ApiError && err.status === 410) || cursor === undefined) throw err;
          reset = true; // the server's database was restored: start over
          return true;
        }
      });
    }
  }

  private async syncMedia(): Promise<void> {
    const { store, api, media } = this.d;
    const snap = await store.snapshot();
    const downloads = new Set(snap.downloads);
    const wanted = new Set(
      snap.notes.filter((n) => downloads.has(n.deckId)).flatMap((n) => assetIdsOf(n)),
    );
    const files = new Map(snap.files.map((f) => [f.id, f]));

    const obsolete = snap.files.filter((f) => !wanted.has(f.id)).map((f) => f.id);
    for (const id of obsolete) await media.delete(id);
    if (obsolete.length > 0) await store.deleteFiles(obsolete);

    const block = async (id: string) => {
      await media.delete(id);
      await store.putFile({ id, status: 'blocked', bytes: 0 });
    };
    const todo = snap.media.filter((m) => {
      const status = files.get(m.id)?.status;
      return wanted.has(m.id) && status !== 'cached' && status !== 'blocked';
    });
    this.set({ mediaLeft: todo.length });
    for (const [i, asset] of todo.entries()) {
      if (!mayStore(asset)) await block(asset.id);
      else {
        let res = await api.media(asset.id);
        for (let tries = 0; res.status === 429 && tries < 5; tries++) {
          await this.d.sleep(1000 * Math.min(60, Number(res.headers.get('retry-after')) || 10));
          res = await api.media(asset.id);
        }
        if (res.status === 401 || res.status === 409) throw new ApiError(res.status, {});
        if (res.ok) {
          const file = await res.blob().catch(() => {
            throw new NetworkError(); // cut off halfway
          });
          await media.put(asset.id, file).catch(() => {
            throw new StorageFullError();
          });
          await store.putFile({ id: asset.id, status: 'cached', bytes: file.size });
        } else if (res.status === 403) await block(asset.id);
        else {
          await media.delete(asset.id);
          await store.putFile({ id: asset.id, status: 'failed', bytes: 0 });
        }
      }
      this.set({ mediaLeft: todo.length - i - 1 });
    }
  }

  async download(deckId: string): Promise<void> {
    await this.d.store.addDownload(deckId);
    // A sync that is already running may have looked at the list of decks before this one was added.
    if (this.syncing) await this.syncing;
    await this.sync();
  }

  async removeDownload(deckId: string): Promise<void> {
    const { store, media } = this.d;
    if (this.syncing) await this.syncing;
    await store.removeDownload(deckId);
    const { downloads, files, notes } = await store.snapshot();
    if (downloads.length === 0) {
      await store.clearContent();
      await media.clear();
      return;
    }
    const keep = new Set(notes.filter((n) => downloads.includes(n.deckId)).flatMap(assetIdsOf));
    const drop = files.filter((f) => !keep.has(f.id)).map((f) => f.id);
    for (const id of drop) await media.delete(id);
    await store.deleteFiles(drop);
  }

  dismissIssues = () => this.d.store.dismissIssues();

  // ---- reading ----------------------------------------------------------------------------------

  async offlineQueue(
    deckId: string | undefined,
    settings: UserSettings,
  ): Promise<OfflineQueue | null> {
    this.configure(settings);
    return buildOfflineQueue(
      await this.d.store.snapshot(),
      settings,
      await this.scheduler(),
      deckId,
      this.d.now(),
    );
  }

  /**
   * Prepares a queue that came from the server for losing the connection halfway: stored pictures are read from
   * the device, unconfirmed cards are left out, and it is known which media would stop working.
   */
  async withLocalMedia(
    queue: StudyQueue,
  ): Promise<StudyQueue & { unavailable: Record<string, UnavailableMedia> }> {
    const snap = await this.d.store.snapshot();
    const pending = new Set(snap.outbox.map((e) => e.cardId));
    const stored = new Set(
      snap.files.filter((f) => f.status === 'cached' || f.status === 'recheck').map((f) => f.id),
    );
    const noteIds = new Set(queue.cards.map((c) => c.noteId));
    return {
      ...queue,
      cards: queue.cards
        .filter((c) => !pending.has(c.cardId))
        .map((c) => {
          const image = c.note.imageAssetId;
          return image && stored.has(image)
            ? { ...c, note: { ...c.note, imageUrl: mediaPath(image) } }
            : c;
        }),
      unavailable: unavailableMedia(
        snap.notes.filter((n) => noteIds.has(n.id)),
        snap,
      ),
    };
  }

  /** Downloaded decks with their size and what is missing offline. */
  async overview(settings: UserSettings): Promise<DeckOverview[]> {
    const snap = await this.d.store.snapshot();
    const scheduler = await schedulerFor(settings);
    const files = new Map<string, FileRow>(snap.files.map((f) => [f.id, f]));
    return snap.decks
      .filter((d) => snap.downloads.includes(d.id))
      .map((d) => {
        const notes = snap.notes.filter((n) => n.deckId === d.id);
        const noteIds = new Set(notes.map((n) => n.id));
        const assets = [...new Set(notes.flatMap(assetIdsOf))];
        const count = (...s: string[]) =>
          assets.filter((id) => s.includes(files.get(id)?.status ?? 'none')).length;
        const queue = buildOfflineQueue(snap, settings, scheduler, d.id, this.d.now(), 1);
        return {
          id: d.id,
          name: d.name,
          downloaded: true,
          ready: Boolean(snap.meta.readyAt),
          cards: snap.cards.filter((c) => noteIds.has(c.noteId)).length,
          due: queue ? queue.counts.learning + queue.counts.review : 0,
          fresh: queue?.counts.new ?? 0,
          stored: count('cached', 'recheck'),
          bytes: assets.reduce((sum, id) => sum + (files.get(id)?.bytes ?? 0), 0),
          blocked: count('blocked'),
          missing: count('failed', 'none'),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }
}

function toPushEvent(event: StudyEvent): SyncPush['events'][number] {
  return event.type === 'review'
    ? { kind: 'review', ...event.body }
    : { kind: 'undo', ...event.body };
}
