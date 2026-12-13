/** Recommendations and learning-booster results. */
import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './accounts.js';
import { articleEnum, cefrEnum } from './content.js';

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
    /** 'article_trainer' | 'listening_drill' | 'typing' | ... */
    kind: text('kind').notNull(),
    noteId: uuid('note_id'),
    correct: boolean('correct').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('booster_result_user_kind_idx').on(t.userId, t.kind, t.createdAt)],
);
