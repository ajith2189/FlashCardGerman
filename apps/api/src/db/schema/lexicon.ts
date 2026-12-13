/** Local verified German lexicon (Wiktionary), Tatoeba index and word frequencies (ADR-012). Global data, not per user. */
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { articleEnum } from './content.js';

export const dictionaryEntry = pgTable(
  'dictionary_entry',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    lemma: text('lemma').notNull(),
    lemmaNormalised: text('lemma_normalised').notNull(),
    /** Part of speech as in Wiktionary: noun, verb, adj, adv, ... */
    pos: text('pos').notNull(),
    /** Grammatical gender as the matching article (nouns only). */
    article: articleEnum('article'),
    plurals: text('plurals')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Inflected forms: verb tenses, participle, comparative/superlative, ... */
    forms: jsonb('forms')
      .$type<unknown[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    ipa: text('ipa')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** Audio file references (e.g. Commons file names) — licences are fetched per file. */
    audioFiles: jsonb('audio_files')
      .$type<unknown[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    senses: jsonb('senses')
      .$type<unknown[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    separable: boolean('separable'),
    reflexive: boolean('reflexive'),
    /** 'haben' | 'sein' | 'haben,sein' */
    auxiliary: text('auxiliary'),
    /** 'en-wiktionary' | 'de-wiktionary' */
    source: text('source').notNull(),
    sourceRevision: text('source_revision'),
    importedAt: timestamp('imported_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('dictionary_entry_lemma_idx').on(t.lemmaNormalised, t.pos)],
);

/** form → lemma table that makes lemmatisation work (ging → gehen). */
export const dictionaryForm = pgTable(
  'dictionary_form',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    entryId: uuid('entry_id')
      .notNull()
      .references(() => dictionaryEntry.id, { onDelete: 'cascade' }),
    form: text('form').notNull(),
    formNormalised: text('form_normalised').notNull(),
    tags: text('tags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
  },
  (t) => [
    index('dictionary_form_norm_idx').on(t.formNormalised),
    index('dictionary_form_entry_idx').on(t.entryId),
  ],
);

export const tatoebaSentence = pgTable(
  'tatoeba_sentence',
  {
    /** Tatoeba sentence id. */
    id: integer('id').primaryKey(),
    text: text('text').notNull(),
    author: text('author'),
    wordCount: smallint('word_count').notNull(),
  },
  (t) => [index('tatoeba_sentence_fts_idx').using('gin', sql`to_tsvector('german', ${t.text})`)],
);

/** English translations of German Tatoeba sentences. */
export const tatoebaTranslation = pgTable(
  'tatoeba_translation',
  {
    /** Tatoeba id of the English sentence. */
    id: integer('id').primaryKey(),
    sentenceId: integer('sentence_id')
      .notNull()
      .references(() => tatoebaSentence.id, { onDelete: 'cascade' }),
    text: text('text').notNull(),
    author: text('author'),
  },
  (t) => [index('tatoeba_translation_sentence_idx').on(t.sentenceId)],
);

/** Only recordings WITH a public licence are imported (empty-licence recordings are dropped). */
export const tatoebaAudio = pgTable(
  'tatoeba_audio',
  {
    /** Tatoeba audio id. */
    id: integer('id').primaryKey(),
    sentenceId: integer('sentence_id')
      .notNull()
      .references(() => tatoebaSentence.id, { onDelete: 'cascade' }),
    author: text('author').notNull(),
    licence: text('licence').notNull(),
    attributionUrl: text('attribution_url'),
    ncLicence: boolean('nc_licence').notNull().default(false),
  },
  (t) => [index('tatoeba_audio_sentence_idx').on(t.sentenceId)],
);

export const wordFrequency = pgTable(
  'word_frequency',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    lemma: text('lemma').notNull(),
    lemmaNormalised: text('lemma_normalised').notNull(),
    rank: integer('rank').notNull(),
    count: bigint('count', { mode: 'number' }),
    /** Frequency band (1 = most frequent) used as a proxy for CEFR level. */
    band: smallint('band').notNull(),
    source: text('source').notNull(),
  },
  (t) => [
    uniqueIndex('word_frequency_source_lemma_uq').on(t.source, t.lemmaNormalised),
    index('word_frequency_rank_idx').on(t.rank),
  ],
);
