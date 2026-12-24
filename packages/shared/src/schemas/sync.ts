/** CONTRACT for Wave 3 offline sync (Phase 6). Reviews are an append-only event log keyed by clientReviewId. */
import { z } from 'zod';
import { CARD_DIRECTIONS } from '../constants.js';
import { mediaAssetSchema } from './media.js';
import { clozeSchema, noteSchema } from './note.js';
import { cardMemorySchema, submitReviewSchema, undoReviewSchema } from './study.js';

export const syncPushSchema = z.object({
  events: z
    .array(
      z.discriminatedUnion('kind', [
        submitReviewSchema.extend({ kind: z.literal('review') }),
        undoReviewSchema.extend({ kind: z.literal('undo') }),
      ]),
    )
    .max(500),
});
export type SyncPush = z.infer<typeof syncPushSchema>;

export const syncPushResultSchema = z.object({
  applied: z.array(z.string()),
  duplicates: z.array(z.string()),
  /** Events that could not be applied (card deleted, etc.), logged in sync_rejection. */
  rejected: z.array(z.object({ clientReviewId: z.string(), reason: z.string() })),
});
export type SyncPushResult = z.infer<typeof syncPushResultSchema>;

export const syncPullQuerySchema = z.object({
  /** Opaque cursor from the previous pull; omit for a full download. */
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(1000).default(500),
});

/**
 * Pull = "everything of mine that changed since the cursor", paged. Deleted rows come back as tombstones
 * (`deleted: true`) so the client can drop them. Shared (read-only) decks are online-only and never part of a pull.
 */
export const syncDeckSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  reverseEnabled: z.boolean(),
  updatedAt: z.string(),
  deleted: z.boolean(),
});
export const syncCardSchema = cardMemorySchema.extend({
  id: z.string(),
  noteId: z.string(),
  direction: z.enum(CARD_DIRECTIONS),
  suspended: z.boolean(),
  isLeech: z.boolean(),
  cloze: clozeSchema.nullable().default(null),
  variant: z.number().int(),
  version: z.number().int(),
  updatedAt: z.string(),
  deleted: z.boolean(),
});
export const syncPullResultSchema = z.object({
  /** Pass back as `cursor` for the next page / the next pull. */
  cursor: z.string(),
  hasMore: z.boolean(),
  decks: z.array(syncDeckSchema),
  notes: z.array(noteSchema.extend({ deleted: z.boolean() })),
  cards: z.array(syncCardSchema),
  /** media_asset rows referenced by the notes above (so offline mode knows what to cache). */
  media: z.array(mediaAssetSchema),
});
export type SyncPullResult = z.infer<typeof syncPullResultSchema>;
