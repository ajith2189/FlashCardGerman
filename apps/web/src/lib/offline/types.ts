import type { CardMemory, Deck, MediaAsset, Note, SyncPullResult, UserSettings } from '@gvs/shared';
import type { StudyEvent } from '../study/review-sender';

export type OfflineDeck = SyncPullResult['decks'][number];
export type OfflineNote = SyncPullResult['notes'][number];
export type OfflineCard = SyncPullResult['cards'][number];
export type { CardMemory, Deck, MediaAsset, Note, UserSettings };

/** A review event that the server has not confirmed yet. `seq` is the order in which the user acted. */
export interface OutboxRow {
  seq: number;
  /** The event's clientReviewId. */
  id: string;
  /** Null when an undo refers to a review this device knows nothing about. */
  cardId: string | null;
  event: StudyEvent;
}

/** Reviews made on this device: lets an undo restore the card and daily limits be counted while offline. */
export interface HistoryRow {
  id: string;
  cardId: string;
  /** The card's memory just before the review; null when the card is not stored on this device. */
  before: CardMemory | null;
  reviewedAt: string;
  undone: boolean;
}

export type FileStatus =
  /** Stored on the device. */
  | 'cached'
  /** Stored, but its licence data was sent again, so permission is checked once more. */
  | 'recheck'
  /** The licence or the provider's terms do not allow storing it. */
  | 'blocked'
  /** Could not be loaded; tried again at the next sync. */
  | 'failed';

export interface FileRow {
  /** media_asset id */
  id: string;
  status: FileStatus;
  bytes: number;
}

/** An answer the server refused for good. Shown to the user until dismissed. */
export interface Issue {
  id: string;
  reason: string;
  /** The word on the card, when it is still known here. */
  label: string | null;
  at: string;
}

export interface Allowance {
  /** When the server reported it. */
  at: string;
  remaining: { new: number; review: number };
}

export interface Meta {
  cursor?: string;
  /** Set when a complete download has finished at least once. */
  readyAt?: string;
  lastSyncAt?: string;
  allowance?: Allowance;
}

export interface Snapshot {
  decks: OfflineDeck[];
  notes: OfflineNote[];
  cards: OfflineCard[];
  media: MediaAsset[];
  downloads: string[];
  files: FileRow[];
  outbox: OutboxRow[];
  history: HistoryRow[];
  meta: Meta;
}

/** Cheap summary for the UI, emitted after every change (also from other tabs). */
export interface StoreSummary {
  pending: number;
  issues: Issue[];
  downloads: string[];
  files: FileRow[];
  meta: Meta;
}

/** Local persistence of ONE user. Every method is atomic. */
export interface OfflineStore {
  addEvent(event: StudyEvent, cardId: string | null, before: CardMemory | null): Promise<void>;
  outbox(limit?: number): Promise<OutboxRow[]>;
  /** Removes confirmed or refused events and stores what they did to the cards. */
  settle(change: {
    seqs: number[];
    memories: Array<{ cardId: string; memory: CardMemory }>;
    issues: Issue[];
  }): Promise<void>;
  cardContext(cardId: string): Promise<{ card: OfflineCard | null; note: OfflineNote | null }>;
  history(id: string): Promise<HistoryRow | null>;
  trimHistory(before: string): Promise<void>;
  /** Applies one page and moves the cursor in the same transaction. `reset` drops all content first. */
  applyPull(page: SyncPullResult, opts: { reset: boolean; now: string }): Promise<void>;
  setMeta(patch: Partial<Meta>): Promise<void>;
  addDownload(deckId: string): Promise<void>;
  removeDownload(deckId: string): Promise<void>;
  putFile(file: FileRow): Promise<void>;
  deleteFiles(ids: string[]): Promise<void>;
  dismissIssues(): Promise<void>;
  /** Drops decks, notes, cards, media and the cursor. Unsent answers stay. */
  clearContent(): Promise<void>;
  snapshot(): Promise<Snapshot>;
  watch(fn: (summary: StoreSummary) => void): () => void;
  close(): void;
}

/** Where licensed media files are kept (Cache Storage in the browser). */
export interface MediaCache {
  put(assetId: string, file: Blob): Promise<void>;
  delete(assetId: string): Promise<void>;
  clear(): Promise<void>;
}
