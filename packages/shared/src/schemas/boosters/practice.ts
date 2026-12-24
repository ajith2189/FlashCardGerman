/** Requests and responses of the "practice" booster group. Owned by that Wave 4 stream (docs/OWNERSHIP.md §8). */
import { z } from 'zod';
import { articleSchema, wordTypeSchema } from '../note.js';

const optionalDeck = z.preprocess((v) => (v === '' ? undefined : v), z.uuid().optional());

/** Query of the drills: `?deckId&limit`. */
export const practiceQuerySchema = z.object({
  deckId: optionalDeck,
  limit: z.coerce.number().int().min(1).max(50).default(12),
});
export type PracticeQuery = z.infer<typeof practiceQuerySchema>;

/* ---- article trainer ---- */

export const articleQuizItemSchema = z.object({
  noteId: z.string(),
  /** Without the article. */
  german: z.string(),
  /** Shown with the question, so a word with two genders is clear. Never names the German article. */
  english: z.string(),
  article: articleSchema,
  /** Every article that is right for this meaning (der/das Joghurt); always contains `article`. */
  accepted: z.array(articleSchema).min(1),
  /** The same spelling with another article and another meaning (der See / die See), shown after the answer. */
  homonyms: z.array(z.object({ article: articleSchema, english: z.string() })),
  imageUrl: z.string().nullable(),
  /** Author and licence of the picture. It can contain the article, so it is shown after the answer. */
  imageAttribution: z.string().nullable(),
  audioAssetId: z.string().nullable(),
});
export type ArticleQuizItem = z.infer<typeof articleQuizItemSchema>;

/** Why a noun is not asked: its article is not certain enough to call an answer wrong. */
export const LEFT_OUT_REASONS = [
  'no-article',
  'ai-only',
  'dictionary-disagrees',
  'several-articles',
] as const;
export const leftOutReasonSchema = z.enum(LEFT_OUT_REASONS);
export type LeftOutReason = z.infer<typeof leftOutReasonSchema>;

export const articleQuizSchema = z.object({
  items: z.array(articleQuizItemSchema),
  /** Nouns that could be asked in this deck (or everywhere). */
  available: z.number().int(),
  leftOut: z.object({
    count: z.number().int(),
    /** The first few of them. */
    items: z.array(
      z.object({ noteId: z.string(), german: z.string(), reason: leftOutReasonSchema }),
    ),
  }),
});
export type ArticleQuiz = z.infer<typeof articleQuizSchema>;

const masteryFigures = {
  answers: z.number().int(),
  correct: z.number().int(),
  /** 0..1, or null when there are fewer answers than the stated minimum. */
  accuracy: z.number().nullable(),
};
export const genderMasterySchema = z.object({
  /** Answers needed before a share is shown. */
  minimum: z.object({ overall: z.number().int(), perArticle: z.number().int() }),
  overall: z.object(masteryFigures),
  articles: z.array(z.object({ article: articleSchema, ...masteryFigures })),
  oftenWrong: z.array(
    z.object({
      noteId: z.string(),
      german: z.string(),
      english: z.string(),
      article: articleSchema,
      wrong: z.number().int(),
      answers: z.number().int(),
    }),
  ),
});
export type GenderMastery = z.infer<typeof genderMasterySchema>;

/* ---- listening drill ---- */

export const listeningItemSchema = z.object({
  exampleId: z.string(),
  noteId: z.string(),
  /** The word this sentence belongs to. */
  word: z.string(),
  german: z.string(),
  english: z.string(),
  /** Author and licence of the sentence itself. */
  sentenceAuthor: z.string().nullable(),
  sentenceLicence: z.string().nullable(),
  /** Served by /api/media/:id/file. */
  audioAssetId: z.string(),
  recording: z.object({
    author: z.string().nullable(),
    licence: z.string(),
    licenceUrl: z.string().nullable(),
    attribution: z.string().nullable(),
    ncLicence: z.boolean(),
  }),
});
export type ListeningItem = z.infer<typeof listeningItemSchema>;

export const listeningDrillSchema = z.object({
  items: z.array(listeningItemSchema),
  /** Example sentences in the selection, and how many of them have a recording of exactly that sentence. */
  sentences: z.number().int(),
  withRecording: z.number().int(),
  /** Words with sentences that have no recording yet; those with a known recording come first. */
  missing: z.array(
    z.object({
      noteId: z.string(),
      word: z.string(),
      /** Tatoeba has a recording of one of its sentences with a public licence. */
      recordingKnown: z.boolean(),
    }),
  ),
});
export type ListeningDrill = z.infer<typeof listeningDrillSchema>;

/* ---- confusable pairs ---- */

export const confusablesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(30),
});

/** Why two words are shown together. */
export const confusableReasonSchema = z.discriminatedUnion('type', [
  /** `answeredNoteId` was typed `times` times when `askedNoteId` was asked. */
  z.object({
    type: z.literal('mixed-up'),
    askedNoteId: z.string(),
    answeredNoteId: z.string(),
    times: z.number().int(),
    lastAt: z.string(),
  }),
  /** The spellings differ in this many letters. */
  z.object({ type: z.literal('similar'), distance: z.number().int() }),
  /** The same spelling with two articles (der See / die See). */
  z.object({ type: z.literal('two-articles') }),
  /** `noteId` looks like the English word `english`, which is the other German word. */
  z.object({ type: z.literal('false-friend'), noteId: z.string(), english: z.string() }),
  /** Not detected (any more), but the user wrote a note about it. */
  z.object({ type: z.literal('saved') }),
]);
export type ConfusableReason = z.infer<typeof confusableReasonSchema>;

export const confusableWordSchema = z.object({
  noteId: z.string(),
  german: z.string(),
  english: z.string(),
  article: articleSchema.nullable(),
  wordType: wordTypeSchema,
  /** How often a card of this word was forgotten. */
  lapses: z.number().int(),
  examples: z.array(
    z.object({
      german: z.string(),
      english: z.string(),
      author: z.string().nullable(),
      licence: z.string().nullable(),
    }),
  ),
});
export type ConfusableWord = z.infer<typeof confusableWordSchema>;

export const confusablePairSchema = z.object({
  /** The word with the smaller note id. */
  a: confusableWordSchema,
  b: confusableWordSchema,
  reasons: z.array(confusableReasonSchema),
  contrastNote: z.string().nullable(),
});
export type ConfusablePair = z.infer<typeof confusablePairSchema>;

export const confusablesSchema = z.object({
  /** Most useful first, at most `limit`. */
  pairs: z.array(confusablePairSchema),
  total: z.number().int(),
  dismissed: z.array(confusablePairSchema),
});
export type Confusables = z.infer<typeof confusablesSchema>;

/** Body of PUT /api/boosters/confusables. The order of the two notes does not matter. */
export const saveConfusableSchema = z
  .object({
    noteAId: z.uuid(),
    noteBId: z.uuid(),
    contrastNote: z
      .string()
      .trim()
      .max(1000)
      .nullable()
      .transform((v) => v || null),
    dismissed: z.boolean(),
  })
  .refine((v) => v.noteAId.toLowerCase() !== v.noteBId.toLowerCase(), {
    path: ['noteBId'],
    message: 'Choose two different words.',
  });
export type SaveConfusable = z.infer<typeof saveConfusableSchema>;
export const savedConfusableSchema = z.object({
  noteAId: z.string(),
  noteBId: z.string(),
  contrastNote: z.string().nullable(),
  dismissed: z.boolean(),
});
export type SavedConfusable = z.infer<typeof savedConfusableSchema>;
