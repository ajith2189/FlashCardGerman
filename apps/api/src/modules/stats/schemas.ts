/**
 * Response contracts of the endpoints this module adds. `/stats/summary` uses `statsSummarySchema` from @gvs/shared
 * unchanged. These belong in packages/shared/src/schemas/stats.ts (see docs/worklogs/stats.md); until then the web
 * keeps matching types in features/stats/api.ts.
 */
import { z } from 'zod';
import {
  ARTICLES,
  CATEGORIES,
  WORD_TYPES,
  recommendationSchema,
  statsSummarySchema,
} from '@gvs/shared';

const ratio = z.number().min(0).max(1).nullable();
const count = z.number().int().nonnegative();

const activity = {
  /** All answers that count (undone answers never do). */
  reviews: count,
  /** Answers other than Again. */
  correct: count,
  /** Answers given to cards that were in the review state (not new, not in learning steps). */
  retentionReviews: count,
  retentionPassed: count,
  /** retentionPassed / retentionReviews, or null when there are too few answers to be meaningful. */
  retention: ratio,
  studyMs: count,
};

export const statsWordSchema = z.object({
  noteId: z.string(),
  deckId: z.string(),
  german: z.string(),
  english: z.string(),
  article: z.enum(ARTICLES).nullable(),
  reviews: count,
  again: count,
  lapses: count,
});

export const statsDetailsSchema = z.object({
  summary: statsSummarySchema,
  today: z.string(),
  timeZone: z.string(),
  dayStartHour: z.number().int(),
  /** First study day with a counted answer; null before the first one. */
  firstReviewDay: z.string().nullable(),
  totalReviews: count,
  /** Part of totalReviews that came from an imported history. */
  importedReviews: count,
  cards: z.object({
    new: count,
    learning: count,
    young: count,
    mature: count,
    suspended: count,
    leeches: count,
  }),
  dueToday: count,
  /** Part of dueToday whose due day has already passed. */
  overdue: count,
  notesWithEstimatedLevel: count,
  retention30: z.object({ passed: count, reviews: count, ratio }),
  time: z.object({ totalMs: count, timedReviews: count, cappedReviews: count }),
  /** 365 study days, oldest first, without gaps; `words` is the cumulative number of words started. */
  days: z.array(z.object({ date: z.string(), ...activity, newCards: count, words: count })),
  /** 53 ISO weeks (Monday), oldest first; the last one is still running. */
  weeks: z.array(z.object({ start: z.string(), ...activity, activeDays: count })),
  hardest: z.array(statsWordSchema),
  mostForgotten: z.array(statsWordSchema),
  leeches: z.array(statsWordSchema),
  /** The thresholds behind "not enough data", so the UI states the same numbers. */
  limits: z.object({
    retention30: count,
    retentionWeek: count,
    retentionDay: count,
    hardest: count,
    matureDays: count,
    answerCapMs: count,
  }),
});
export type StatsDetails = z.infer<typeof statsDetailsSchema>;
export type StatsWord = z.infer<typeof statsWordSchema>;

export const recommendationItemSchema = recommendationSchema.extend({
  wordType: z.enum(WORD_TYPES),
  plural: z.string().nullable(),
  /** Where article, plural and meaning come from. */
  source: z.object({ name: z.string(), url: z.string(), licence: z.string() }),
});
export type RecommendationItem = z.infer<typeof recommendationItemSchema>;

export const recommendationListSchema = z.object({
  items: z.array(recommendationItemSchema),
  /** False when no dictionary has been imported: nothing can be recommended then. */
  dictionaryReady: z.boolean(),
  /** False when no frequency list has been imported: only topic words are available. */
  frequencyReady: z.boolean(),
  aiAvailable: z.boolean(),
  /** True when an AI provider chose the order. Facts and reasons never come from it. */
  aiUsed: z.boolean(),
  /** Why the AI order was not used, for the user. */
  aiNotice: z.string().nullable(),
});
export type RecommendationList = z.infer<typeof recommendationListSchema>;

export const recommendationQuerySchema = z.object({
  category: z.preprocess((v) => (v === '' ? undefined : v), z.enum(CATEGORIES).optional()),
  limit: z.coerce.number().int().min(1).max(24).default(8),
});
export type RecommendationQuery = z.infer<typeof recommendationQuerySchema>;

export const addRecommendationSchema = z.object({ deckId: z.uuid() });
export const addRecommendationResultSchema = z.object({
  recommendation: z.object({ id: z.string(), status: z.enum(['open', 'added', 'dismissed']) }),
  /** Null only when the note was added earlier and has been deleted since. */
  noteId: z.string().nullable(),
  /** False when the word was already in one of the user's decks (repeated request, or added elsewhere). */
  created: z.boolean(),
});
