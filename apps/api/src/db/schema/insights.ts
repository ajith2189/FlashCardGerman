/** Recommendations and learning-booster results. */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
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
import { articleEnum, cefrEnum, note } from './content.js';

export const recommendationStatusEnum = pgEnum('recommendation_status', [
  'new',
  'accepted',
  'dismissed',
]);

export const recommendation = pgTable(
  'recommendation',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    lemma: text('lemma').notNull(),
    lemmaNormalised: text('lemma_normalised').notNull(),
    article: articleEnum('article'),
    english: text('english'),
    reason: text('reason').notNull(),
    category: text('category'),
    cefrLevel: cefrEnum('cefr_level'),
    score: doublePrecision('score').notNull().default(0),
    status: recommendationStatusEnum('status').notNull().default('new'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('recommendation_user_lemma_uq').on(t.userId, t.lemmaNormalised),
    index('recommendation_user_status_idx').on(t.userId, t.status),
  ],
);

/** Results of article-trainer / listening-drill rounds ("gender mastery" stats). Separate from FSRS review logs. */
export const boosterResult = pgTable(
  'booster_result',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** Made by the client, so a repeated request is stored once. */
    clientResultId: uuid('client_result_id')
      .notNull()
      .default(sql`gen_random_uuid()`),
    /** BOOSTER_KINDS in @gvs/shared. */
    kind: text('kind').notNull(),
    noteId: uuid('note_id'),
    correct: boolean('correct').notNull(),
    durationMs: integer('duration_ms'),
    /** `{ answer }`: what the user chose or typed. */
    payload: jsonb('payload').$type<Record<string, unknown>>(),
    answeredAt: timestamp('answered_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('booster_result_user_kind_idx').on(t.userId, t.kind, t.answeredAt),
    uniqueIndex('booster_result_client_uq').on(t.userId, t.clientResultId),
  ],
);

/** What the user decided about two words they mix up. Detected pairs without a decision have no row. */
export const confusablePair = pgTable(
  'confusable_pair',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** The smaller id comes first, so a pair exists once. */
    noteAId: uuid('note_a_id')
      .notNull()
      .references(() => note.id, { onDelete: 'cascade' }),
    noteBId: uuid('note_b_id')
      .notNull()
      .references(() => note.id, { onDelete: 'cascade' }),
    /** Written by the user. */
    contrastNote: text('contrast_note'),
    dismissed: boolean('dismissed').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('confusable_pair_uq').on(t.userId, t.noteAId, t.noteBId),
    index('confusable_pair_note_b_idx').on(t.noteBId),
    check('confusable_pair_order', sql`${t.noteAId} < ${t.noteBId}`),
  ],
);
