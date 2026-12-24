/** Review history. Statistics and FSRS state are always rebuildable from review_log (ADR-010/011). */
import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './accounts.js';
import { card } from './content.js';

export const ratingEnum = pgEnum('rating', ['again', 'hard', 'good', 'easy']);
export const reviewKindEnum = pgEnum('review_kind', ['review', 'undo', 'manual_reset', 'import']);

export const reviewLog = pgTable(
  'review_log',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    cardId: uuid('card_id')
      .notNull()
      .references(() => card.id, { onDelete: 'cascade' }),
    /** Generated on the client (UUIDv7). Makes uploads idempotent. */
    clientReviewId: uuid('client_review_id').notNull(),
    kind: reviewKindEnum('kind').notNull().default('review'),
    /** For kind = 'undo': the client_review_id being undone. */
    undoesReviewId: uuid('undoes_review_id'),
    /** Null for undo / manual_reset. */
    rating: ratingEnum('rating'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }).notNull(),
    durationMs: integer('duration_ms'),
    /** Card FSRS state before and after (snapshot used for Undo and audits). */
    stateBefore: jsonb('state_before').$type<Record<string, unknown>>(),
    stateAfter: jsonb('state_after').$type<Record<string, unknown>>(),
    device: text('device'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('review_log_client_uq').on(t.userId, t.clientReviewId),
    index('review_log_user_time_idx').on(t.userId, t.reviewedAt),
    index('review_log_card_time_idx').on(t.cardId, t.reviewedAt),
    // "Was this answer undone?" is asked for every counted answer; undo rows are rare.
    index('review_log_undo_idx')
      .on(t.userId, t.undoesReviewId)
      .where(sql`${t.kind} = 'undo'`),
  ],
);

/** Uploaded reviews that could not be applied (e.g. the card was deleted elsewhere): reported, never silently dropped. */
export const syncRejection = pgTable(
  'sync_rejection',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    clientReviewId: uuid('client_review_id').notNull(),
    cardId: uuid('card_id'),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
  },
  (t) => [index('sync_rejection_user_idx').on(t.userId)],
);
