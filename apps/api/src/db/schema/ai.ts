/** AI provider configuration (admin) and generation bookkeeping (ADR-013). */
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { user } from './accounts.js';

export const jobStatusEnum = pgEnum('job_status', ['pending', 'running', 'succeeded', 'failed']);

/** Global (admin-managed) provider settings. The API key is AES-256-GCM encrypted and never returned. */
export const providerConfig = pgTable(
  'provider_config',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    /** 'gemini' | 'anthropic' | 'openai' | 'ollama' */
    provider: text('provider').notNull(),
    model: text('model').notNull(),
    apiKeyEnc: text('api_key_enc'),
    /** Ollama (and custom endpoints) use a base URL instead of a key. */
    baseUrl: text('base_url'),
    enabled: boolean('enabled').notNull().default(false),
    /** Lower number = tried first; the next enabled provider is the fallback. */
    priority: integer('priority').notNull().default(100),
    dailyLimitPerUser: integer('daily_limit_per_user'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [uniqueIndex('provider_config_provider_uq').on(t.provider)],
);

export const generationJob = pgTable(
  'generation_job',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    input: text('input').notNull(),
    inputType: text('input_type'),
    status: jobStatusEnum('status').notNull().default('pending'),
    result: jsonb('result').$type<Record<string, unknown>>(),
    providerUsed: text('provider_used'),
    model: text('model'),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6 }),
    error: text('error'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('generation_job_user_time_idx').on(t.userId, t.createdAt)],
);

/** The same lemma is never generated twice for the same prompt version. */
export const generationCache = pgTable(
  'generation_cache',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    lemmaNormalised: text('lemma_normalised').notNull(),
    inputType: text('input_type').notNull(),
    promptVersion: text('prompt_version').notNull(),
    result: jsonb('result').$type<Record<string, unknown>>().notNull(),
    providerUsed: text('provider_used'),
    model: text('model'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('generation_cache_key_uq').on(t.lemmaNormalised, t.inputType, t.promptVersion),
  ],
);
