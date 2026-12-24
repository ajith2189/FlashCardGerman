/** Requests and responses of the "reader" booster group. Owned by that Wave 4 stream (docs/OWNERSHIP.md §8). */
import { z } from 'zod';
import { ARTICLES, WORD_TYPES } from '../../constants.js';
import type { Article, WordType } from '../../constants.js';
import { normalizeLemma } from '../../german.js';
import { generationDraftSchema } from '../generation.js';

export const READER_MAX_CHARS = 20_000;
/** An example sentence of a note may not be longer (exampleInputSchema). */
export const READER_MAX_EXAMPLE_CHARS = 500;

/* ---------------------------------------------------------------- reader: analysis ------------------------ */

/** The text is used for this one answer: it is neither stored nor logged. All offsets are UTF-16 offsets into it. */
export const readerAnalyseSchema = z.object({
  text: z
    .string()
    .max(READER_MAX_CHARS, `The text may have at most ${READER_MAX_CHARS} characters.`)
    .refine((t) => t.trim().length > 0, 'Paste a text first.'),
});

/** One dictionary word that a word of the text can be. */
export const readerCandidateSchema = z.object({
  /** Dictionary entries with these facts (several senses, or both Wiktionary editions). */
  entryIds: z.array(z.string()).min(1),
  lemma: z.string(),
  wordType: z.enum(WORD_TYPES),
  /** As in the dictionary; null when it has none or several. */
  article: z.enum(ARTICLES).nullable(),
  /** False for a reading that the spelling (upper or lower case) or a separated prefix makes improbable. */
  likely: z.boolean(),
  /** The form of the text is a verb whose prefix stands elsewhere in the sentence ("rufe … an"). A suggestion. */
  separated: z.boolean(),
  /** Position in the frequency list, 1 = most frequent; null without a list. */
  rank: z.number().int().nullable(),
  known: z.boolean(),
});
export type ReaderCandidate = z.infer<typeof readerCandidateSchema>;

/**
 * known: in the user's decks. unknown: in the dictionary, not in the decks. ambiguous: the word can be several
 * dictionary words and only some of them are in the decks. missing: not in the dictionary and not in the decks.
 */
export const READER_STATUSES = ['known', 'unknown', 'ambiguous', 'missing'] as const;
export type ReaderStatus = (typeof READER_STATUSES)[number];

export const readerWordSchema = z.object({
  /** As written in the text (for a separated verb: "rufe … an"). */
  surface: z.string(),
  candidates: z.array(readerCandidateSchema),
  /** The written form itself is in the user's decks, whatever the dictionary says. */
  surfaceKnown: z.boolean(),
  rank: z.number().int().nullable(),
});
export type ReaderWord = z.infer<typeof readerWordSchema>;

export const readerOccurrenceSchema = z.object({
  start: z.number().int(),
  end: z.number().int(),
  /** Index into `words`. */
  word: z.number().int(),
});
export type ReaderOccurrence = z.infer<typeof readerOccurrenceSchema>;

export const readerAnalysisSchema = z.object({
  sentences: z.array(
    z.object({
      start: z.number().int(),
      end: z.number().int(),
      words: z.array(readerOccurrenceSchema),
    }),
  ),
  /** Distinct words, so that adding one card can change all its occurrences at once. */
  words: z.array(readerWordSchema),
  /** False when no dictionary is imported: base forms are then unknown. */
  dictionaryAvailable: z.boolean(),
  frequencyAvailable: z.boolean(),
});
export type ReaderAnalysis = z.infer<typeof readerAnalysisSchema>;

/** The key a written word is looked up with: no soft hyphens, one kind of apostrophe and hyphen. */
export const surfaceKey = (surface: string): string =>
  normalizeLemma(
    surface
      .replace(/\u00ad/g, '')
      .replace(/’/g, "'")
      .replace(/[‐‑]/g, '-'),
  );

/** What is needed of a note to decide whether a word is known. */
export interface KnownWord {
  lemma: string;
  wordType: WordType;
  article: Article | null;
  /** Other written forms the note itself contains (plural, principal parts), normalised. */
  forms: string[];
}

/** Null for sentences and phrases: having a sentence as a card does not mean knowing its words. */
export function knownWordOf(note: {
  german: string;
  wordType: WordType;
  article?: string | null;
  plural?: string | null;
  infinitive?: string | null;
  grammar?: Record<string, unknown> | null;
}): KnownWord | null {
  if (note.wordType === 'sentence' || note.wordType === 'phrase') return null;
  const plain = (s: string) => normalizeLemma(s).replace(/^sich /, '');
  const parts = note.grammar?.principalParts;
  const partForms =
    parts && typeof parts === 'object'
      ? Object.values(parts).flatMap((v) => (Array.isArray(v) ? v : [v]))
      : [];
  const forms = [note.german, note.plural, note.infinitive, ...partForms]
    .filter((f): f is string => typeof f === 'string' && f.trim() !== '')
    .map(plain);
  return {
    lemma: plain(note.wordType === 'verb' && note.infinitive ? note.infinitive : note.german),
    wordType: note.wordType,
    article: ARTICLES.find((a) => a === note.article) ?? null,
    forms: [...new Set(forms)],
  };
}

/** "das Band" and "der Band", or "essen" and "das Essen", are different words. */
export function isKnownAs(
  c: { lemma: string; wordType: WordType; article: Article | null },
  k: KnownWord,
): boolean {
  return (
    normalizeLemma(c.lemma).replace(/^sich /, '') === k.lemma &&
    (c.wordType === k.wordType || c.wordType === 'other' || k.wordType === 'other') &&
    (!c.article || !k.article || c.article === k.article)
  );
}

export function readerStatus(w: Pick<ReaderWord, 'candidates' | 'surfaceKnown'>): ReaderStatus {
  if (w.candidates.length === 0) return w.surfaceKnown ? 'known' : 'missing';
  const likely = w.candidates.filter((c) => c.likely);
  const known = likely.filter((c) => c.known).length;
  // "das Essen" is a card, the text has the verb "essen": say that it is unclear instead of picking one.
  if (known === 0) return w.surfaceKnown ? 'ambiguous' : 'unknown';
  return known === likely.length ? 'known' : 'ambiguous';
}

/**
 * The words after `added` was put into a deck: every occurrence changes, nothing else does. `chosen` is the word for
 * which the user picked this reading; its other readings no longer make it ambiguous.
 */
export function withKnownWord(words: ReaderWord[], added: KnownWord, chosen = -1): ReaderWord[] {
  return words.map((w, index) => {
    const surfaceKnown = w.surfaceKnown || added.forms.includes(surfaceKey(w.surface));
    const hits = w.candidates.map((c) => !c.known && isKnownAs(c, added));
    if (surfaceKnown === w.surfaceKnown && !hits.includes(true)) return w;
    return {
      ...w,
      surfaceKnown,
      candidates: w.candidates.map((c, i) => {
        if (hits[i]) return { ...c, known: true, likely: c.likely || index === chosen };
        return index === chosen && hits.includes(true) ? { ...c, likely: false } : c;
      }),
    };
  });
}

/* ------------------------------------------------- reader: dictionary facts and translation --------------- */

export const readerEntriesRequestSchema = z.object({
  entryIds: z.array(z.uuid()).min(1).max(12),
});

export const readerEntrySchema = z.object({
  entryId: z.string(),
  glossesEn: z.array(z.string()),
  glossesDe: z.array(z.string()),
  /** Facts the dictionary does not have (article, plural, ...); shown as missing, never filled in. */
  missing: z.array(z.string()),
  source: z.object({ url: z.string(), licence: z.string(), attribution: z.string() }),
  /** Ready for the card form: dictionary facts with their provenance, without examples. */
  draft: generationDraftSchema,
});
export type ReaderEntry = z.infer<typeof readerEntrySchema>;
export const readerEntriesSchema = z.object({ entries: z.array(readerEntrySchema) });
export type ReaderEntries = z.infer<typeof readerEntriesSchema>;

export const readerTranslateSchema = z.object({
  sentence: z.string().trim().min(1).max(READER_MAX_EXAMPLE_CHARS),
});
/** Written by an AI: the user interface must label it as such until the user edits it. */
export const readerTranslationSchema = z.object({ english: z.string(), model: z.string() });
export type ReaderTranslation = z.infer<typeof readerTranslationSchema>;

/* ------------------------------------------------------------------------- word families ----------------- */

export const familiesQuerySchema = z
  .object({
    noteId: z.uuid().optional(),
    lemma: z.string().trim().min(1).max(100).optional(),
    /** One exact dictionary entry, for words with several entries (der Band, das Band). */
    entryId: z.uuid().optional(),
  })
  .refine((q) => [q.noteId, q.lemma, q.entryId].filter((v) => v !== undefined).length === 1, {
    message: 'Give either noteId, lemma or entryId.',
  });

const familyWordSchema = z.object({
  entryId: z.string(),
  lemma: z.string(),
  wordType: z.enum(WORD_TYPES),
  /** From the dictionary entry of this very word, or null. */
  article: z.enum(ARTICLES).nullable(),
  gloss: z.string().nullable(),
  /** The user's own note with this word, if there is one. */
  noteId: z.string().nullable(),
});
export type FamilyWord = z.infer<typeof familyWordSchema>;

export const relatedWordSchema = familyWordSchema.extend({
  /** Why it is listed, e.g. "ab- + fahren". */
  reason: z.string(),
  /** dictionary: the data itself links the words. pattern: only the spelling suggests it ("possibly related"). */
  evidence: z.enum(['dictionary', 'pattern']),
});
export type RelatedWord = z.infer<typeof relatedWordSchema>;

export const compoundPartSchema = familyWordSchema.extend({
  /** The letters of the compound that belong to this part ("Häuser" for Haus). */
  written: z.string(),
  /** Linking letters after this part ("en" in Krank-en-haus), or "". */
  linking: z.string(),
});
export type CompoundPart = z.infer<typeof compoundPartSchema>;

export const wordFamilySchema = z.object({
  lemma: z.string(),
  wordType: z.enum(WORD_TYPES).nullable(),
  article: z.enum(ARTICLES).nullable(),
  dictionaryAvailable: z.boolean(),
  inDictionary: z.boolean(),
  /** Possible ways to split a compound noun, most plausible first. Always a suggestion. */
  splits: z.array(z.array(compoundPartSchema).min(2)),
  related: z.array(relatedWordSchema),
});
export type WordFamily = z.infer<typeof wordFamilySchema>;
