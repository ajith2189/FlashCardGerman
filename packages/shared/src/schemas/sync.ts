/** CONTRACT for Wave 3 offline sync (Phase 6). Reviews are an append-only event log keyed by clientReviewId. */
import { z } from 'zod';
import { submitReviewSchema, undoReviewSchema } from './study.js';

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
