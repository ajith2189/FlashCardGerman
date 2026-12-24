import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  defaultUserSettings,
  type SyncPullResult,
  type SyncPush,
  type SyncPushResult,
} from '@gvs/shared';
import { getScheduler, newMemory } from '@gvs/study';
import { ApiError } from '../api';
import { OfflineEngine } from './engine';
import { asset, card, deck, minutes, note, reviewEvent, T0, undoEvent } from './fixtures';
import { createMemoryStore } from './memory-store';
import { memoryOf } from './project';
import { NetworkError, type SyncApi } from './sync-api';
import type { Snapshot } from './types';

const page = (over: Partial<SyncPullResult> = {}): SyncPullResult => ({
  cursor: 'c1',
  hasMore: false,
  decks: [],
  notes: [],
  cards: [],
  media: [],
  ...over,
});

/** A server that remembers event ids, like the real one. */
function fakeServer() {
  const log: SyncPush['events'] = [];
  const s = {
    log,
    batches: [] as string[][],
    online: true,
    reject: new Map<string, string>(),
    pushError: null as Error | null,
    pulls: [] as Array<string | undefined>,
    pages: [] as Array<SyncPullResult | Error>,
    files: new Map<string, () => Response>(),
    mediaCalls: [] as string[],
  };
  const api: SyncApi = {
    async push(events) {
      if (!s.online) throw new NetworkError();
      if (s.pushError) throw s.pushError;
      s.batches.push(events.map((e) => e.clientReviewId));
      const res: SyncPushResult = { applied: [], duplicates: [], rejected: [] };
      for (const e of events) {
        const id = e.clientReviewId;
        const reason = s.reject.get(id);
        if (reason) res.rejected.push({ clientReviewId: id, reason });
        else if (log.some((l) => l.clientReviewId === id)) res.duplicates.push(id);
        else {
          log.push(e);
          res.applied.push(id);
        }
      }
      return res;
    },
    async pull(cursor) {
      if (!s.online) throw new NetworkError();
      s.pulls.push(cursor);
      const next = s.pages.shift() ?? page();
      if (next instanceof Error) throw next;
      return next;
    },
    remaining: async () => ({ new: 20, review: 200 }),
    async media(id) {
      s.mediaCalls.push(id);
      return s.files.get(id)?.() ?? new Response(null, { status: 404 });
    },
  };
  return { ...s, state: s, api };
}

const engines: OfflineEngine[] = [];
function setup(initial: Partial<Snapshot> = {}) {
  const server = fakeServer();
  const { store, state, isClosed } = createMemoryStore(initial);
  const cache = new Map<string, Blob>();
  const engine = new OfflineEngine({
    userId: 'u1',
    store,
    api: server.api,
    media: {
      put: async (id, blob) => void cache.set(id, blob),
      delete: async (id) => void cache.delete(id),
      clear: async () => cache.clear(),
    },
    now: () => minutes(30),
    isOnline: () => true,
    backoffMs: () => 1000,
    sleep: async () => {},
  });
  engines.push(engine);
  return { engine, server: server.state, store, state, cache, isClosed };
}
afterEach(() => {
  engines.splice(0).forEach((e) => e.stop());
  vi.useRealTimers();
});
const settled = async (e: OfflineEngine) => {
  await e.flush();
  await e.flush();
};

const content = (): Partial<Snapshot> => ({
  decks: [deck('d1')],
  notes: [note('n1', 'd1', { german: 'Brot' })],
  cards: [card('k1', 'n1')],
  downloads: ['d1'],
  meta: { cursor: 'c0', readyAt: T0.toISOString() },
});

describe('review queue', () => {
  it('keeps answers while offline and sends them in order afterwards', async () => {
    const { engine, server, state } = setup();
    server.online = false;
    const a = reviewEvent('k1', minutes(1));
    const events = [a, reviewEvent('k2', minutes(2)), undoEvent(a, minutes(3))];
    for (const e of events) await engine.enqueue(e);
    await settled(engine);
    expect(state.outbox).toHaveLength(3);
    expect(engine.getStatus()).toMatchObject({ online: false, error: 'offline' });
    server.online = true;
    await engine.sync();
    expect(server.batches).toEqual([events.map((e) => e.body.clientReviewId)]);
    expect(state.outbox).toEqual([]);
    expect(engine.getStatus()).toMatchObject({ online: true, error: null });
  });

  it('sends the same ids again after a lost answer and accepts "duplicate"', async () => {
    const { engine, server, state } = setup();
    const e = reviewEvent('k1', minutes(1));
    server.log.push({ kind: 'review', ...e.body }); // the server has it, the device never heard back
    await engine.enqueue(e);
    await settled(engine);
    expect(server.log).toHaveLength(1);
    expect(state.outbox).toEqual([]);
  });

  it('retries on its own while something is waiting', async () => {
    vi.useFakeTimers();
    const { engine, server, state } = setup();
    server.pushError = new ApiError(500, {});
    await engine.enqueue(reviewEvent('k1', minutes(1)));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await settled(engine);
    expect(engine.getStatus().error).toBe('server');
    server.pushError = null;
    await vi.advanceTimersByTimeAsync(1100);
    expect(state.outbox).toEqual([]);
  });

  it('sends answers given while an upload is running', async () => {
    const { engine, server, state } = setup();
    await Promise.all([1, 2, 3, 4].map((n) => engine.enqueue(reviewEvent(`k${n}`, minutes(n)))));
    await settled(engine);
    expect(server.log).toHaveLength(4);
    expect(state.outbox).toEqual([]);
  });

  it.each([
    [401, 'signed_out'],
    [409, 'different_user'],
    [403, 'server'],
    [404, 'server'],
  ] as const)('keeps the queue when the server answers %i', async (status, error) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { engine, server, state } = setup();
    server.pushError = new ApiError(status, {});
    await engine.enqueue(reviewEvent('k1', minutes(1)));
    await settled(engine);
    expect(state.outbox).toHaveLength(1);
    expect(engine.getStatus().error).toBe(error);
  });

  it('isolates one malformed event instead of blocking the others', async () => {
    const { engine, server, state } = setup();
    const [good, bad, last] = [1, 2, 3].map((n) => reviewEvent(`k${n}`, minutes(n)));
    server.online = false;
    for (const e of [good!, bad!, last!]) await engine.enqueue(e);
    await settled(engine);
    server.online = true;
    const push = vi.fn(async (events: SyncPush['events']): Promise<SyncPushResult> => {
      if (events.some((e) => e.clientReviewId === bad!.body.clientReviewId))
        throw new ApiError(400, {});
      return { applied: events.map((e) => e.clientReviewId), duplicates: [], rejected: [] };
    });
    (engine as unknown as { d: { api: SyncApi } }).d.api.push = push;
    await settled(engine);
    expect(state.outbox).toEqual([]);
    expect(state.issues).toMatchObject([{ id: bad!.body.clientReviewId, reason: 'invalid' }]);
  });

  it('reports refused answers with the word, but not the undo of a refused answer', async () => {
    const { engine, server, state } = setup(content());
    const e = reviewEvent('k1', minutes(1));
    const undo = undoEvent(e, minutes(2));
    server.reject.set(e.body.clientReviewId, 'card_deleted');
    server.reject.set(undo.body.clientReviewId, 'review_not_found');
    server.online = false;
    await engine.enqueue(e);
    await engine.enqueue(undo);
    server.online = true;
    await settled(engine);
    expect(state.issues).toMatchObject([{ reason: 'card_deleted', label: 'Brot' }]);
    expect(state.outbox).toEqual([]);
    // a refused answer must not change the card
    expect(memoryOf(state.cards[0]!)).toEqual(newMemory(T0));
  });

  it('remembers the predicted state of confirmed answers, and can undo them offline', async () => {
    const { engine, server, state } = setup(content());
    const e = reviewEvent('k1', minutes(1), 'easy');
    await engine.enqueue(e);
    await settled(engine);
    const s = await getScheduler();
    expect(memoryOf(state.cards[0]!)).toEqual(s.review(newMemory(T0), 'easy', minutes(1)));
    const queued = () => engine.offlineQueue('d1', defaultUserSettings);
    expect((await queued())!.cards).toEqual([]);
    server.online = false;
    await engine.enqueue(undoEvent(e, minutes(2)));
    expect((await queued())!.cards.map((c) => c.memory)).toEqual([newMemory(T0)]);
  });
});

describe('download', () => {
  it('uploads first, follows all pages and stores the cursor', async () => {
    const { engine, server, state } = setup();
    server.pages.push(
      page({ cursor: 'p1', hasMore: true, decks: [deck('d1')] }),
      page({ cursor: 'p2', notes: [note('n1', 'd1')], cards: [card('k1', 'n1')] }),
    );
    await engine.download('d1');
    expect(server.pulls).toEqual([undefined, 'p1']);
    expect(state.meta).toMatchObject({ cursor: 'p2', readyAt: minutes(30).toISOString() });
    expect((await engine.overview(defaultUserSettings))[0]).toMatchObject({ cards: 1, fresh: 1 });
  });

  it('does not download anything while answers cannot be delivered', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { engine, server } = setup(content());
    server.pushError = new ApiError(500, {});
    await engine.enqueue(reviewEvent('k1', minutes(1)));
    await engine.sync();
    expect(server.pulls).toEqual([]);
  });

  it('takes over edits, suspensions and deletions from other devices', async () => {
    const { engine, server, state } = setup({
      ...content(),
      notes: [note('n1', 'd1'), note('n2', 'd1')],
      cards: [card('k1', 'n1'), card('k2', 'n2')],
    });
    server.pages.push(
      page({
        notes: [note('n1', 'd1', { english: 'edited' }), note('n2', 'd1', { deleted: true })],
        cards: [card('k1', 'n1', { suspended: true }), card('k2', 'n2', { deleted: true })],
      }),
      page({ decks: [deck('d1', { deleted: true })] }),
    );
    await engine.sync();
    expect(state.notes.map((n) => n.english)).toEqual(['edited']);
    expect(state.cards.map((c) => [c.id, c.suspended])).toEqual([['k1', true]]);
    expect((await engine.offlineQueue('d1', defaultUserSettings))!.cards).toEqual([]);
    await engine.sync();
    expect(state.downloads).toEqual([]);
  });

  it('starts over when the server no longer knows the cursor', async () => {
    const { engine, server, state } = setup(content());
    server.pages.push(new ApiError(410, {}), page({ cursor: 'fresh', decks: [deck('d1')] }));
    await engine.sync();
    expect(server.pulls).toEqual(['c0', undefined]);
    expect(state.notes).toEqual([]);
    expect(state.meta.cursor).toBe('fresh');
  });

  it('stores only permitted media, asks again after a change and removes what lost permission', async () => {
    const { engine, server, state, cache } = setup({
      ...content(),
      notes: [
        note('n1', 'd1', { audioAssetId: 'ok', imageAssetId: 'unsplash' }),
        note('n2', 'd1', { audioAssetId: 'forbidden', imageAssetId: 'gone' }),
        note('n3', 'other', { audioAssetId: 'elsewhere' }),
      ],
      media: [
        asset('ok'),
        asset('unsplash', { type: 'image', provider: 'unsplash' }),
        asset('forbidden'),
        asset('gone', { type: 'image', provider: 'wikimedia-commons' }),
        asset('elsewhere'),
      ],
    });
    let allowed = true;
    let busy = true;
    server.files.set('ok', () => {
      if (busy) {
        busy = false;
        return new Response(null, { status: 429, headers: { 'Retry-After': '1' } });
      }
      return allowed ? new Response('mp3') : new Response(null, { status: 403 });
    });
    server.files.set('forbidden', () => new Response(null, { status: 403 }));
    await engine.sync();
    expect([...cache.keys()]).toEqual(['ok']);
    expect(server.mediaCalls).not.toContain('unsplash');
    expect(server.mediaCalls).not.toContain('elsewhere');
    const status = () => Object.fromEntries(state.files.map((f) => [f.id, f.status]));
    expect(status()).toEqual({
      ok: 'cached',
      unsplash: 'blocked',
      forbidden: 'blocked',
      gone: 'failed',
    });

    server.mediaCalls.length = 0;
    await engine.sync();
    expect(server.mediaCalls).toEqual(['gone']); // nothing else is fetched twice

    allowed = false;
    server.pages.push(page({ media: [asset('ok')] }));
    await engine.sync();
    expect([...cache.keys()]).toEqual([]);
    expect(status().ok).toBe('blocked');
  });

  it('removes a deck with its media, and all content with the last one, but no unsent answers', async () => {
    const { engine, server, state, cache } = setup({
      decks: [deck('d1'), deck('d2')],
      notes: [note('n1', 'd1', { audioAssetId: 'a1' }), note('n2', 'd2', { audioAssetId: 'a2' })],
      cards: [card('k1', 'n1'), card('k2', 'n2')],
      media: [asset('a1'), asset('a2')],
      downloads: ['d1', 'd2'],
      meta: { cursor: 'c0' },
    });
    for (const id of ['a1', 'a2']) server.files.set(id, () => new Response(id));
    await engine.sync();
    expect([...cache.keys()]).toEqual(['a1', 'a2']);
    await engine.removeDownload('d1');
    expect([...cache.keys()]).toEqual(['a2']);
    server.online = false;
    await engine.enqueue(reviewEvent('k2', minutes(1)));
    await engine.removeDownload('d2');
    expect([state.notes, state.cards, state.files, [...cache.keys()]]).toEqual([[], [], [], []]);
    expect(state.meta.cursor).toBeUndefined();
    expect(state.outbox).toHaveLength(1);
  });

  it('says so when the device is full, without retrying for ever', async () => {
    vi.useFakeTimers();
    const { engine, server } = setup({
      ...content(),
      notes: [note('n1', 'd1', { audioAssetId: 'a1' })],
      media: [asset('a1')],
    });
    server.files.set('a1', () => new Response('x'));
    (engine as unknown as { d: { media: { put: unknown } } }).d.media.put = async () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
    await engine.sync();
    expect(engine.getStatus()).toMatchObject({ error: 'storage', online: true });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('lifecycle', () => {
  it('syncs at start, on reconnect and when it becomes visible; stops for good', async () => {
    const { engine, server, state, isClosed } = setup(content());
    engine.start();
    await engine.sync();
    expect(server.pulls).toHaveLength(1);
    expect(engine.getStatus().loaded).toBe(true);
    window.dispatchEvent(new Event('offline'));
    expect(engine.getStatus().online).toBe(false);
    window.dispatchEvent(new Event('online'));
    await engine.sync();
    document.dispatchEvent(new Event('visibilitychange'));
    await engine.sync();
    expect(server.pulls).toHaveLength(3);
    engine.stop();
    window.dispatchEvent(new Event('online'));
    await Promise.resolve();
    expect(server.pulls).toHaveLength(3);
    expect(isClosed()).toBe(true);
    expect(state.meta.lastSyncAt).toBeTruthy();
  });
});
