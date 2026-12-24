/** CONTRACT for Wave 3 statistics and recommendations (Phase 7). */
import { z } from 'zod';
import { ARTICLES, CATEGORIES, WORD_TYPES } from '../constants.js';

export const statsSummarySchema = z.object({
  streakDays: z.number().int(),
  longestStreakDays: z.number().int(),
  reviewsToday: z.number().int(),
  newToday: z.number().int(),
  totalNotes: z.number().int(),
  totalCards: z.number().int(),
  retention: z.number().min(0).max(1).nullable(),
  /** reviews per day for the heatmap, ISO date keys. */
  daily: z.array(
    z.object({ date: z.string(), reviews: z.number().int(), correct: z.number().int() }),
  ),
  forecast: z.array(z.object({ date: z.string(), due: z.number().int() })),
  byState: z.record(z.string(), z.number().int()),
  /** Note counts per CEFR level (estimated levels are flagged as such in the UI). */
  byLevel: z.record(z.string(), z.number().int()),
});
export type StatsSummary = z.infer<typeof statsSummarySchema>;

export const recommendationSchema = z.object({
  id: z.string(),
  category: z.enum(CATEGORIES),
  german: z.string(),
  english: z.string(),
  article: z.string().nullable(),
  cefrLevel: z.string().nullable(),
  cefrEstimated: z.boolean(),
  /** Why this was suggested, e.g. "frequent word in 'Restaurants and food'". */
  reason: z.string(),
  status: z.enum(['open', 'added', 'dismissed']),
});
export type Recommendation = z.infer<typeof recommendationSchema>;

/* Added when the stats stream was integrated: the full statistics page and the recommendation endpoints. */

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
  article: z.enum(ARTICLES).nullable(),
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
export type AddRecommendationResult = z.infer<typeof addRecommendationResultSchema>;
