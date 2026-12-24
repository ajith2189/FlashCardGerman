/** Decks, notes, examples and cards (Anki-style Note → Card split). */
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
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { Cloze } from '@gvs/shared';
import { user } from './accounts.js';
import { mediaAsset } from './media.js';

export const inputTypeEnum = pgEnum('input_type', ['word', 'phrase', 'sentence']);
export const wordTypeEnum = pgEnum('word_type', [
  'noun',
  'verb',
  'adjective',
  'adverb',
  'other',
  'phrase',
  'sentence',
]);
export const articleEnum = pgEnum('article', ['der', 'die', 'das']);
export const cefrEnum = pgEnum('cefr_level', ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']);
export const cardDirectionEnum = pgEnum('card_direction', ['en_to_de', 'de_to_en', 'cloze']);
export const cardStateEnum = pgEnum('card_state', ['new', 'learning', 'review', 'relearning']);
export const exampleSourceEnum = pgEnum('example_source', ['tatoeba', 'ai', 'user', 'import']);

const pk = () =>
  uuid('id')
    .primaryKey()
    .default(sql`gen_random_uuid()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
const deletedAt = () => timestamp('deleted_at', { withTimezone: true });

export const deck = pgTable(
  'deck',
  {
    id: pk(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** New notes in this deck also get a German → English card. */
    reverseEnabled: boolean('reverse_enabled').notNull().default(false),
    /** Set when created from a starter template; prevents creating the same starter deck twice. */
    starterKey: text('starter_key'),
    version: integer('version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [
    uniqueIndex('deck_owner_name_uq')
      .on(t.ownerId, sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} is null`),
    index('deck_owner_idx').on(t.ownerId),
  ],
);

/** Read-only share of a deck with one user. Learning progress is never shared. */
export const deckShare = pgTable(
  'deck_share',
  {
    id: pk(),
    deckId: uuid('deck_id')
      .notNull()
      .references(() => deck.id, { onDelete: 'cascade' }),
    sharedWithUserId: text('shared_with_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    permission: text('permission').notNull().default('read'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('deck_share_uq').on(t.deckId, t.sharedWithUserId),
    index('deck_share_user_idx').on(t.sharedWithUserId),
    check('deck_share_read_only', sql`${t.permission} = 'read'`),
  ],
);

/** Link-based share: the signed-in recipient accepts it, which creates a deck_share row. */
export const deckShareLink = pgTable(
  'deck_share_link',
  {
    id: pk(),
    deckId: uuid('deck_id')
      .notNull()
      .references(() => deck.id, { onDelete: 'cascade' }),
    /** SHA-256 of the token; the token itself is shown once. */
    tokenHash: text('token_hash').notNull().unique(),
    createdBy: text('created_by')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('deck_share_link_deck_idx').on(t.deckId)],
);

export const note = pgTable(
  'note',
  {
    id: pk(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    deckId: uuid('deck_id')
      .notNull()
      .references(() => deck.id, { onDelete: 'cascade' }),
    inputType: inputTypeEnum('input_type').notNull().default('word'),
    originalInput: text('original_input'),
    /** German word/phrase/sentence WITHOUT the article (the article has its own field). */
    german: text('german').notNull(),
    english: text('english').notNull(),
    article: articleEnum('article'),
    plural: text('plural'),
    infinitive: text('infinitive'),
    wordType: wordTypeEnum('word_type').notNull().default('other'),
    /** Type-specific grammar details (verb forms, comparison, ...). */
    grammar: jsonb('grammar')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    usageNotes: text('usage_notes'),
    /** Personal mnemonic (leech rescue); never shown to people a deck is shared with. */
    memoryHook: text('memory_hook'),
    /** 'ai' | 'user' */
    memoryHookSource: text('memory_hook_source').$type<'ai' | 'user'>(),
    cefrLevel: cefrEnum('cefr_level'),
    /** The level was estimated (frequency band / AI), not taken from an official list. */
    cefrEstimated: boolean('cefr_estimated').notNull().default(false),
    category: text('category'),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Per-field confidence, source and warnings (see FieldMeta in @gvs/shared). */
    fieldMeta: jsonb('field_meta')
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    sources: jsonb('sources')
      .$type<unknown[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    /** One image per note, used on both card sides. */
    imageAssetId: uuid('image_asset_id').references(() => mediaAsset.id, { onDelete: 'set null' }),
    audioAssetId: uuid('audio_asset_id').references(() => mediaAsset.id, { onDelete: 'set null' }),
    /** Lowercased, article-free lemma used for duplicate detection and lookups. */
    lemmaNormalised: text('lemma_normalised').notNull(),
    version: integer('version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [
    index('note_owner_lemma_idx').on(t.ownerId, t.lemmaNormalised),
    index('note_deck_idx').on(t.deckId),
    index('note_tags_idx').using('gin', t.tags),
    // A sentence or phrase never has an article, plural or infinitive; each form belongs to its word type.
    check(
      'note_no_forms_on_sentence',
      sql`${t.wordType} not in ('sentence', 'phrase') or (${t.article} is null and ${t.plural} is null and ${t.infinitive} is null)`,
    ),
    check(
      'note_article_plural_nouns_only',
      sql`(${t.article} is null and ${t.plural} is null) or ${t.wordType} = 'noun'`,
    ),
    check(
      'note_memory_hook_source',
      sql`(${t.memoryHook} is null) = (${t.memoryHookSource} is null) and (${t.memoryHookSource} is null or ${t.memoryHookSource} in ('ai', 'user'))`,
    ),
    check('note_infinitive_verbs_only', sql`${t.infinitive} is null or ${t.wordType} = 'verb'`),
  ],
);

export const noteExample = pgTable(
  'note_example',
  {
    id: pk(),
    noteId: uuid('note_id')
      .notNull()
      .references(() => note.id, { onDelete: 'cascade' }),
    german: text('german').notNull(),
    english: text('english').notNull(),
    source: exampleSourceEnum('source').notNull().default('user'),
    /** Tatoeba sentence id, etc. */
    sourceId: text('source_id'),
    author: text('author'),
    licence: text('licence'),
    /** Only set when the recording belongs to EXACTLY this sentence. */
    audioAssetId: uuid('audio_asset_id').references(() => mediaAsset.id, { onDelete: 'set null' }),
    position: smallint('position').notNull().default(0),
  },
  (t) => [index('note_example_note_idx').on(t.noteId)],
);

export const card = pgTable(
  'card',
  {
    id: pk(),
    noteId: uuid('note_id')
      .notNull()
      .references(() => note.id, { onDelete: 'cascade' }),
    /** Denormalised for fast "due cards of user" queries. */
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    direction: cardDirectionEnum('direction').notNull().default('en_to_de'),
    /** Distinguishes several cards of one direction (e.g. cloze per example sentence). */
    variant: smallint('variant').notNull().default(0),
    /** Sentence snapshot of a cloze card (clozeSchema). */
    cloze: jsonb('cloze').$type<Cloze>(),
    // FSRS state (ts-fsrs 6 Card): see ADR-010.
    due: timestamp('due', { withTimezone: true }).notNull().defaultNow(),
    stability: doublePrecision('stability').notNull().default(0),
    difficulty: doublePrecision('difficulty').notNull().default(0),
    scheduledDays: integer('scheduled_days').notNull().default(0),
    learningSteps: integer('learning_steps').notNull().default(0),
    reps: integer('reps').notNull().default(0),
    lapses: integer('lapses').notNull().default(0),
    state: cardStateEnum('state').notNull().default('new'),
    lastReview: timestamp('last_review', { withTimezone: true }),
    suspended: boolean('suspended').notNull().default(false),
    isLeech: boolean('is_leech').notNull().default(false),
    version: integer('version').notNull().default(1),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    deletedAt: deletedAt(),
  },
  (t) => [
    uniqueIndex('card_note_direction_uq')
      .on(t.noteId, t.direction, t.variant)
      .where(sql`${t.deletedAt} is null`),
    index('card_due_idx')
      .on(t.ownerId, t.suspended, t.due)
      .where(sql`${t.deletedAt} is null`),
    index('card_note_idx').on(t.noteId),
    check('card_cloze_data', sql`(${t.direction} = 'cloze') = (${t.cloze} is not null)`),
  ],
);
