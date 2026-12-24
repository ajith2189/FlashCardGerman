import { Dexie, liveQuery, type EntityTable, type Table } from 'dexie';
import type { SyncPullResult } from '@gvs/shared';
import type {
  FileRow,
  HistoryRow,
  Issue,
  MediaAsset,
  Meta,
  OfflineCard,
  OfflineDeck,
  OfflineNote,
  OfflineStore,
  OutboxRow,
  Snapshot,
  StoreSummary,
} from './types';

export const DB_PREFIX = 'gvs-offline-user-';
const META_KEY = 'meta';

/** One database per user: nothing of one account can ever be read through another one. */
export class UserDb extends Dexie {
  outbox!: EntityTable<OutboxRow, 'seq'>;
  history!: EntityTable<HistoryRow, 'id'>;
  decks!: EntityTable<OfflineDeck, 'id'>;
  notes!: EntityTable<OfflineNote, 'id'>;
  cards!: EntityTable<OfflineCard, 'id'>;
  media!: EntityTable<MediaAsset, 'id'>;
  files!: EntityTable<FileRow, 'id'>;
  issues!: EntityTable<Issue, 'id'>;
  downloads!: Table<{ deckId: string }, string>;
  meta!: Table<Meta & { key: string }, string>;

  constructor(userId: string) {
    super(DB_PREFIX + userId);
    this.version(1).stores({
      outbox: '++seq, &id',
      history: 'id, reviewedAt',
      decks: 'id',
      notes: 'id',
      cards: 'id',
      media: 'id',
      files: 'id',
      issues: 'id',
      downloads: 'deckId',
      meta: 'key',
    });
  }

  get contentTables(): Table[] {
    return [this.decks, this.notes, this.cards, this.media];
  }
}

export function createDexieStore(db: UserDb): OfflineStore {
  const readMeta = async (): Promise<Meta> => {
    const { key: _key, ...meta } = (await db.meta.get(META_KEY)) ?? { key: META_KEY };
    return meta;
  };
  const writeMeta = async (meta: Meta) => void (await db.meta.put({ ...meta, key: META_KEY }));

  return {
    addEvent: (event, cardId, before) =>
      db.transaction('rw', db.outbox, db.history, async () => {
        await db.outbox.add({ id: event.body.clientReviewId, cardId, event });
        if (event.type === 'review')
          await db.history.put({
            id: event.body.clientReviewId,
            cardId: event.body.cardId,
            before,
            reviewedAt: event.body.reviewedAt,
            undone: false,
          });
        else await db.history.update(event.body.undoesClientReviewId, { undone: true });
      }),

    outbox: (limit) => {
      const rows = db.outbox.orderBy('seq');
      return (limit === undefined ? rows : rows.limit(limit)).toArray();
    },

    settle: ({ seqs, memories, issues }) =>
      db.transaction('rw', db.outbox, db.cards, db.issues, async () => {
        await db.outbox.bulkDelete(seqs);
        for (const { cardId, memory } of memories) await db.cards.update(cardId, memory);
        await db.issues.bulkPut(issues);
      }),

    async cardContext(cardId) {
      const card = (await db.cards.get(cardId)) ?? null;
      return { card, note: card ? ((await db.notes.get(card.noteId)) ?? null) : null };
    },
    history: async (id) => (await db.history.get(id)) ?? null,
    trimHistory: async (before) =>
      void (await db.history.where('reviewedAt').below(before).delete()),

    applyPull: (page: SyncPullResult, { reset, now }) =>
      db.transaction('rw', [...db.contentTables, db.files, db.downloads, db.meta], async () => {
        if (reset) for (const t of db.contentTables) await t.clear();
        const split = <T extends { id: string; deleted: boolean }>(rows: T[]) => ({
          put: rows.filter((r) => !r.deleted),
          gone: rows.filter((r) => r.deleted).map((r) => r.id),
        });
        const [decks, notes, cards] = [split(page.decks), split(page.notes), split(page.cards)];
        await db.decks.bulkPut(decks.put);
        await db.decks.bulkDelete(decks.gone);
        await db.downloads.bulkDelete(decks.gone);
        await db.notes.bulkPut(notes.put);
        await db.notes.bulkDelete(notes.gone);
        await db.cards.bulkPut(cards.put);
        await db.cards.bulkDelete(cards.gone);
        await db.media.bulkPut(page.media);
        for (const { id } of page.media) {
          const file = await db.files.get(id);
          if (file?.status === 'cached') await db.files.update(id, { status: 'recheck' });
          else if (file?.status === 'blocked') await db.files.delete(id);
        }
        await writeMeta({
          ...(await readMeta()),
          cursor: page.cursor,
          ...(page.hasMore ? {} : { readyAt: now }),
        });
      }),

    setMeta: (patch) =>
      db.transaction('rw', db.meta, async () => writeMeta({ ...(await readMeta()), ...patch })),
    addDownload: async (deckId) => void (await db.downloads.put({ deckId })),
    removeDownload: (deckId) => db.downloads.delete(deckId),
    putFile: async (file) => void (await db.files.put(file)),
    deleteFiles: (ids) => db.files.bulkDelete(ids),
    dismissIssues: () => db.issues.clear(),

    clearContent: () =>
      db.transaction('rw', [...db.contentTables, db.files, db.downloads, db.meta], async () => {
        for (const t of [...db.contentTables, db.files, db.downloads]) await t.clear();
        const { cursor: _c, readyAt: _r, ...rest } = await readMeta();
        await writeMeta(rest);
      }),

    snapshot: () =>
      db.transaction('r', db.tables, async (): Promise<Snapshot> => {
        const [decks, notes, cards, media, downloads, files, outbox, history, meta] =
          await Promise.all([
            db.decks.toArray(),
            db.notes.toArray(),
            db.cards.toArray(),
            db.media.toArray(),
            db.downloads.toArray(),
            db.files.toArray(),
            db.outbox.orderBy('seq').toArray(),
            db.history.toArray(),
            readMeta(),
          ]);
        return {
          decks,
          notes,
          cards,
          media,
          downloads: downloads.map((d) => d.deckId),
          files,
          outbox,
          history,
          meta,
        };
      }),

    watch(fn) {
      const sub = liveQuery(async (): Promise<StoreSummary> => {
        const [pending, issues, downloads, files, meta] = await Promise.all([
          db.outbox.count(),
          db.issues.toArray(),
          db.downloads.toArray(),
          db.files.toArray(),
          readMeta(),
        ]);
        return { pending, issues, downloads: downloads.map((d) => d.deckId), files, meta };
      }).subscribe({ next: fn, error: (err) => console.error('Offline store failed', err) });
      return () => sub.unsubscribe();
    },
    close: () => db.close(),
  };
}
