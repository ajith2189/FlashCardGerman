/** In-memory OfflineStore for unit tests (jsdom has no IndexedDB). The Dexie one is covered by e2e/offline. */
import type { HistoryRow, Issue, OfflineStore, Snapshot, StoreSummary } from './types';

export function createMemoryStore(initial: Partial<Snapshot> = {}) {
  const s: Snapshot & { issues: Issue[] } = {
    decks: [],
    notes: [],
    cards: [],
    media: [],
    downloads: [],
    files: [],
    outbox: [],
    history: [],
    meta: {},
    issues: [],
    ...structuredClone(initial),
  };
  let seq = 0;
  let closed = false;
  const watchers = new Set<(x: StoreSummary) => void>();
  const changed = () => {
    for (const w of watchers)
      w({
        pending: s.outbox.length,
        issues: [...s.issues],
        downloads: [...s.downloads],
        files: [...s.files],
        meta: s.meta,
      });
  };
  const merge = <T extends { id: string; deleted: boolean }>(rows: T[], page: T[]): T[] => {
    const ids = new Set(page.map((r) => r.id));
    return [...rows.filter((r) => !ids.has(r.id)), ...page.filter((r) => !r.deleted)];
  };
  const store: OfflineStore = {
    async addEvent(event, cardId, before) {
      s.outbox.push({ seq: ++seq, id: event.body.clientReviewId, cardId, event });
      if (event.type === 'review') {
        const row: HistoryRow = {
          id: event.body.clientReviewId,
          cardId: event.body.cardId,
          before,
          reviewedAt: event.body.reviewedAt,
          undone: false,
        };
        s.history.push(row);
      } else {
        const target = s.history.find((h) => h.id === event.body.undoesClientReviewId);
        if (target) target.undone = true;
      }
      changed();
    },
    outbox: async (limit) => s.outbox.slice(0, limit),
    async settle({ seqs, memories, issues }) {
      s.outbox = s.outbox.filter((r) => !seqs.includes(r.seq));
      for (const { cardId, memory } of memories)
        s.cards = s.cards.map((c) => (c.id === cardId ? { ...c, ...memory } : c));
      s.issues.push(...issues);
      changed();
    },
    async cardContext(id) {
      const card = s.cards.find((c) => c.id === id) ?? null;
      return { card, note: s.notes.find((n) => n.id === card?.noteId) ?? null };
    },
    history: async (id) => s.history.find((h) => h.id === id) ?? null,
    async trimHistory(before) {
      s.history = s.history.filter((h) => h.reviewedAt >= before);
    },
    async applyPull(page, { reset, now }) {
      if (reset) Object.assign(s, { decks: [], notes: [], cards: [], media: [] });
      s.decks = merge(s.decks, page.decks);
      s.notes = merge(s.notes, page.notes);
      s.cards = merge(s.cards, page.cards);
      const gone = page.decks.filter((d) => d.deleted).map((d) => d.id);
      s.downloads = s.downloads.filter((d) => !gone.includes(d));
      const assets = page.media.map((m) => m.id);
      s.media = [...s.media.filter((m) => !assets.includes(m.id)), ...page.media];
      s.files = s.files
        .filter((f) => !(assets.includes(f.id) && f.status === 'blocked'))
        .map((f) =>
          assets.includes(f.id) && f.status === 'cached' ? { ...f, status: 'recheck' as const } : f,
        );
      s.meta = { ...s.meta, cursor: page.cursor, ...(page.hasMore ? {} : { readyAt: now }) };
      changed();
    },
    async setMeta(patch) {
      s.meta = { ...s.meta, ...patch };
      changed();
    },
    async addDownload(id) {
      s.downloads = [...new Set([...s.downloads, id])];
      changed();
    },
    async removeDownload(id) {
      s.downloads = s.downloads.filter((d) => d !== id);
      changed();
    },
    async putFile(file) {
      s.files = [...s.files.filter((f) => f.id !== file.id), file];
      changed();
    },
    async deleteFiles(ids) {
      s.files = s.files.filter((f) => !ids.includes(f.id));
      changed();
    },
    async dismissIssues() {
      s.issues = [];
      changed();
    },
    async clearContent() {
      const { cursor: _c, readyAt: _r, ...meta } = s.meta;
      Object.assign(s, { decks: [], notes: [], cards: [], media: [], files: [], downloads: [] });
      s.meta = meta;
      changed();
    },
    snapshot: async () => structuredClone(s),
    watch(fn) {
      watchers.add(fn);
      changed();
      return () => void watchers.delete(fn);
    },
    close: () => void (closed = true),
  };
  return { store, state: s, isClosed: () => closed };
}
