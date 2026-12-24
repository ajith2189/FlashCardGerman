/** Requests and responses of the "insights" booster group. Owned by that Wave 4 stream (docs/OWNERSHIP.md §8). */
import { z } from 'zod';
import { statsDetailsSchema } from '../stats.js';

const count = z.number().int().nonnegative();
const ratio = z.number().min(0).max(1).nullable();
/** A study day, "2026-12-24". */
const day = z.iso.date();
/** An ISO week, "2026-W52". Whether the year has a week 53 is checked by the API. */
const isoWeek = z.string().regex(/^20\d\d-W(0[1-9]|[1-4]\d|5[0-3])$/, 'Use a week like 2026-W52.');

/* ---- streak with rest days, dashboard ---- */

/** What GET /api/stats/details returns: the statistics plus what the dashboard and the rest days need. */
export const statsPageSchema = statsDetailsSchema.extend({
  streak: z.object({
    /** The setting `streakRestDay`. */
    restDayOn: z.boolean(),
    /** Missed days inside the current streak that did not break it, oldest first. Never part of the day count. */
    restDays: z.array(day),
    /** The day that used up the rest day of the running ISO week, or null while it is still free. */
    usedThisWeek: day.nullable(),
  }),
  /** Words in the user's decks with at least one card that is past the first learning steps. */
  learnedWords: count,
});
export type StatsPageData = z.infer<typeof statsPageSchema>;

/* ---- weekly report ---- */

/** Query of GET /api/boosters/weekly-report. Default: the last complete week. */
export const weeklyReportQuerySchema = z.object({
  week: z.preprocess((v) => (v === '' ? undefined : v), isoWeek.optional()),
});

/** The rules that choose one of these are documented in apps/api/src/modules/boosters/insights/report.ts. */
export const SUGGESTIONS = [
  'first-words',
  'restart',
  'heavy-week',
  'articles',
  'leeches',
  'weak-category',
  'low-retention',
  'more-days',
  'new-words',
  'keep-going',
] as const;
export type SuggestionKind = (typeof SUGGESTIONS)[number];

const weekFiguresSchema = z.object({
  reviews: count,
  /** Study days with at least one answer. */
  activeDays: z.number().int().min(0).max(7),
  /** Words that reached the review state for the first time, by any of their cards. */
  wordsLearned: count,
  /** As on the statistics page; `ratio` is null below limits.retention answers. */
  retention: z.object({ passed: count, reviews: count, ratio }),
});

export const weeklyReportSchema = z.object({
  week: isoWeek,
  /** Monday and Sunday. */
  start: day,
  end: day,
  /** The week is not over yet. */
  running: z.boolean(),
  /** Neighbouring weeks to read: none before the first review, none after the running week. */
  previousWeek: isoWeek.nullable(),
  nextWeek: isoWeek.nullable(),
  figures: weekFiguresSchema,
  /** The week before; null unless both weeks are over and have at least limits.comparison answers. */
  before: weekFiguresSchema.nullable(),
  categories: z.object({
    /** Lowest retention among the categories with at least limits.category answers; null when there is no clear one. */
    weakest: z.object({ name: z.string(), passed: count, reviews: count, ratio }).nullable(),
    /** Number of categories with enough answers to be compared. */
    compared: count,
    /** Answers on learned cards of words that have no category. */
    withoutCategory: count,
  }),
  /** Article trainer; null when it is switched off. `ratio` is null below limits.articles answers. */
  articles: z.object({ correct: count, answers: count, ratio }).nullable(),
  /** The next 7 days from today, from the due dates as they are now. An estimate, whatever week is shown. */
  ahead: z.object({
    from: day,
    to: day,
    due: count,
    /** Part of `due` that is left over from earlier days. */
    overdue: count,
    busiest: z.object({ date: day, due: count }).nullable(),
  }),
  /** Where the user stands today; the reasons of the suggestion refer to it. */
  now: z.object({
    leeches: count,
    newCards: count,
    newCardsPerDay: count,
    desiredRetention: z.number(),
  }),
  suggestion: z.enum(SUGGESTIONS),
  /** The fewest answers behind each "not enough data". */
  limits: z.object({ retention: count, category: count, comparison: count, articles: count }),
});
export type WeeklyReport = z.infer<typeof weeklyReportSchema>;
