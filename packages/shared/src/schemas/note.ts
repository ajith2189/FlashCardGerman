import { z } from 'zod';
import {
  ARTICLES,
  CARD_DIRECTIONS,
  CARD_STATES,
  CEFR_LEVELS,
  INPUT_TYPES,
  WORD_TYPES,
} from '../constants.js';
import type { WordType } from '../constants.js';
import { cleanText, normalizeTags } from '../german.js';

export const articleSchema = z.enum(ARTICLES);
export const cefrSchema = z.enum(CEFR_LEVELS);
export const wordTypeSchema = z.enum(WORD_TYPES);

const tagsSchema = z
  .array(z.string().trim().min(1).max(40))
  .max(20)
  .transform((t) => normalizeTags(t));

const text = (max: number) => z.string().transform(cleanText).pipe(z.string().min(1).max(max));
const optionalText = (max: number) =>
  z
    .string()
    .transform(cleanText)
    .pipe(z.string().max(max))
    .transform((v) => (v === '' ? null : v));

export const exampleInputSchema = z.object({
  german: text(500),
  english: text(500),
  /** Provenance, kept for attribution (Tatoeba sentences are CC BY). Defaults to "user". */
  source: z.enum(['tatoeba', 'ai', 'user', 'import']).optional(),
  sourceId: z.string().max(100).nullable().optional(),
  author: z.string().max(200).nullable().optional(),
  licence: z.string().max(100).nullable().optional(),
});
export type ExampleInput = z.infer<typeof exampleInputSchema>;

export const exampleSchema = exampleInputSchema.extend({
  id: z.string(),
  source: z.enum(['tatoeba', 'ai', 'user', 'import']),
  sourceId: z.string().nullable(),
  author: z.string().nullable(),
  licence: z.string().nullable(),
  audioAssetId: z.string().nullable(),
  position: z.number().int(),
});
export type Example = z.infer<typeof exampleSchema>;

/** Grammar rules: forms belong to their word type; a sentence or phrase never has any (MASTER_PROMPT §8). */
export function validateNoteForms(
  n: {
    wordType: WordType;
    article?: string | null;
    plural?: string | null;
    infinitive?: string | null;
  },
  ctx: z.RefinementCtx,
) {
  const hasForm = (v: string | null | undefined) => v !== null && v !== undefined && v !== '';
  if (n.wordType === 'noun') {
    if (!hasForm(n.article)) {
      ctx.addIssue({
        code: 'custom',
        path: ['article'],
        message: 'A noun needs its article (der, die or das). Please confirm the gender.',
      });
    }
  } else if (hasForm(n.article) || hasForm(n.plural)) {
    ctx.addIssue({
      code: 'custom',
      path: ['article'],
      message: 'Only nouns have an article and a plural.',
    });
  }
  if (n.wordType !== 'verb' && hasForm(n.infinitive)) {
    ctx.addIssue({
      code: 'custom',
      path: ['infinitive'],
      message: 'Only verbs have an infinitive.',
    });
  }
}

const noteFields = {
  german: text(500),
  english: text(500),
  wordType: wordTypeSchema.default('other'),
  article: articleSchema.nullable().optional(),
  plural: optionalText(120).nullable().optional(),
  infinitive: optionalText(120).nullable().optional(),
  grammar: z.record(z.string(), z.unknown()).default({}),
  usageNotes: optionalText(1000).nullable().optional(),
  cefrLevel: cefrSchema.nullable().optional(),
  category: optionalText(60).nullable().optional(),
  tags: tagsSchema.default([]),
  examples: z.array(exampleInputSchema).max(10).default([]),
};

export const createNoteSchema = z
  .object({
    deckId: z.uuid(),
    ...noteFields,
    originalInput: optionalText(1000).nullable().optional(),
    /** Set by the generation pipeline: the level came from a frequency estimate, and where each field came from. */
    cefrEstimated: z.boolean().optional(),
    fieldMeta: z.record(z.string(), z.unknown()).optional(),
    sources: z.array(z.unknown()).max(50).optional(),
    /** Also create a German → English card. Defaults to the deck's setting. */
    createReverse: z.boolean().optional(),
  })
  .superRefine((n, ctx) => validateNoteForms(n, ctx));
export type CreateNoteInput = z.infer<typeof createNoteSchema>;

export const updateNoteSchema = z
  .object({
    deckId: z.uuid().optional(),
    german: noteFields.german.optional(),
    english: noteFields.english.optional(),
    wordType: wordTypeSchema.optional(),
    article: noteFields.article,
    plural: noteFields.plural,
    infinitive: noteFields.infinitive,
    grammar: z.record(z.string(), z.unknown()).optional(),
    usageNotes: noteFields.usageNotes,
    cefrLevel: noteFields.cefrLevel,
    category: noteFields.category,
    tags: tagsSchema.optional(),
    examples: z.array(exampleInputSchema).max(10).optional(),
    /** Optimistic concurrency: if given and stale, the API answers 409 with the current note. */
    version: z.number().int().optional(),
  })
  .strict();
export type UpdateNoteInput = z.infer<typeof updateNoteSchema>;

/** A personal memory hook (mnemonic). An AI suggestion stays labelled as AI until the user edits it. */
export const memoryHookSchema = z.object({
  text: text(500),
  source: z.enum(['ai', 'user']),
});
export type MemoryHook = z.infer<typeof memoryHookSchema>;

/**
 * Snapshot of the sentence behind a cloze card, stored on the card, so editing or removing the example later does
 * not break it. `gaps` are UTF-16 offsets into `text`, ascending and not overlapping (two for a separated verb).
 */
export const clozeSchema = z
  .object({
    text: text(500),
    english: text(500),
    gaps: z
      .array(z.object({ start: z.number().int().min(0), end: z.number().int().min(1) }))
      .min(1)
      .max(3),
    source: z.enum(['tatoeba', 'ai', 'user', 'import']),
    sourceId: z.string().nullable(),
    author: z.string().nullable(),
    licence: z.string().nullable(),
  })
  .refine(
    (c) =>
      c.gaps.every(
        (g, i) => g.start < g.end && g.end <= c.text.length && g.start >= (c.gaps[i - 1]?.end ?? 0),
      ),
    { path: ['gaps'], message: 'The gaps do not fit the sentence.' },
  );
export type Cloze = z.infer<typeof clozeSchema>;

export const cardSummarySchema = z.object({
  id: z.string(),
  direction: z.enum(CARD_DIRECTIONS),
  state: z.enum(CARD_STATES),
  due: z.string(),
  suspended: z.boolean(),
  isLeech: z.boolean(),
  /** Set for `direction: 'cloze'` only. */
  cloze: clozeSchema.nullable().default(null),
});
export type CardSummary = z.infer<typeof cardSummarySchema>;

export const noteSchema = z.object({
  id: z.string(),
  deckId: z.string(),
  inputType: z.enum(INPUT_TYPES),
  originalInput: z.string().nullable(),
  german: z.string(),
  english: z.string(),
  wordType: wordTypeSchema,
  article: articleSchema.nullable(),
  plural: z.string().nullable(),
  infinitive: z.string().nullable(),
  grammar: z.record(z.string(), z.unknown()),
  usageNotes: z.string().nullable(),
  /** Personal: always null in read-only shared views. */
  memoryHook: memoryHookSchema.nullable().default(null),
  cefrLevel: cefrSchema.nullable(),
  cefrEstimated: z.boolean(),
  category: z.string().nullable(),
  tags: z.array(z.string()),
  fieldMeta: z.record(z.string(), z.unknown()),
  sources: z.array(z.unknown()),
  imageAssetId: z.string().nullable(),
  audioAssetId: z.string().nullable(),
  examples: z.array(exampleSchema),
  /** Omitted in read-only shared views: learning progress is never shared. */
  cards: z.array(cardSummarySchema).optional(),
  version: z.number().int(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Note = z.infer<typeof noteSchema>;

/** Query-string field: an empty value means "not set". */
const csv = <T extends z.ZodType>(s: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), s.optional());

export const noteSearchSchema = z.object({
  deckId: csv(z.uuid()),
  q: csv(z.string().trim().max(200)),
  tag: csv(z.string().trim().max(40)),
  category: csv(z.string().trim().max(60)),
  cefr: csv(cefrSchema),
  wordType: csv(wordTypeSchema),
  /** Card-state filter. `due` = learning/review cards due now. */
  state: csv(z.enum(['new', 'learning', 'review', 'due', 'suspended', 'leech'])),
  /** FSRS difficulty bucket of the note's cards: unrated (new), easy (<4), medium (4–7), hard (>7). */
  difficulty: csv(z.enum(['unrated', 'easy', 'medium', 'hard'])),
  sort: z.enum(['recent', 'alpha']).default('recent'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
export type NoteSearch = z.infer<typeof noteSearchSchema>;

export const noteListSchema = z.object({
  items: z.array(noteSchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});
export type NoteList = z.infer<typeof noteListSchema>;

export const bulkActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('move'),
    noteIds: z.array(z.uuid()).min(1).max(500),
    deckId: z.uuid(),
  }),
  z.object({
    action: z.literal('add_tags'),
    noteIds: z.array(z.uuid()).min(1).max(500),
    tags: tagsSchema,
  }),
  z.object({
    action: z.literal('remove_tags'),
    noteIds: z.array(z.uuid()).min(1).max(500),
    tags: tagsSchema,
  }),
  z.object({
    action: z.literal('suspend'),
    noteIds: z.array(z.uuid()).min(1).max(500),
    suspended: z.boolean(),
  }),
  z.object({ action: z.literal('delete'), noteIds: z.array(z.uuid()).min(1).max(500) }),
]);
export type BulkAction = z.infer<typeof bulkActionSchema>;

export const duplicateCheckSchema = z.object({
  /** The word to check (article optional: "das Brot" and "Brot" are the same lemma). */
  lemma: z.string().trim().min(1).max(500),
});
export const duplicateResultSchema = z.object({
  duplicates: z.array(
    z.object({
      noteId: z.string(),
      deckId: z.string(),
      deckName: z.string(),
      german: z.string(),
      english: z.string(),
    }),
  ),
});
export type DuplicateResult = z.infer<typeof duplicateResultSchema>;
