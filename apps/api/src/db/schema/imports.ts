/** Import jobs (Anki .apkg, CSV). Imports stage rows first so a failure never touches existing data. */
import { sql } from 'drizzle-orm';
import { bigint, index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { user } from './accounts.js';
import { jobStatusEnum } from './ai.js';

export const importTypeEnum = pgEnum('import_type', ['apkg', 'csv']);

export const importJob = pgTable(
  'import_job',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    type: importTypeEnum('type').notNull(),
    status: jobStatusEnum('status').notNull().default('pending'),
    filename: text('filename'),
    /** Field mapping chosen in the preview step. */
    mapping: jsonb('mapping').$type<Record<string, unknown>>(),
    progress: jsonb('progress').$type<Record<string, unknown>>(),
    /** Summary and per-row errors. */
    report: jsonb('report').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('import_job_user_idx').on(t.userId, t.createdAt)],
);

export const importStaging = pgTable(
  'import_staging',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    jobId: uuid('job_id')
      .notNull()
      .references(() => importJob.id, { onDelete: 'cascade' }),
    row: jsonb('row').$type<Record<string, unknown>>().notNull(),
    /** 'pending' | 'imported' | 'skipped' | 'error' */
    status: text('status').notNull().default('pending'),
    error: text('error'),
  },
  (t) => [index('import_staging_job_idx').on(t.jobId, t.status)],
);
