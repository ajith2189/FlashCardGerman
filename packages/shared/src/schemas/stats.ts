/** CONTRACT for Wave 3 statistics and recommendations (Phase 7). */
import { z } from 'zod';
import { CATEGORIES } from '../constants.js';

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
