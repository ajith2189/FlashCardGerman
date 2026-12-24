/** Test data only: the report of 14 to 20 December 2026, read on 24 December. */
import type { WeeklyReport } from '@gvs/shared';

export const reportFixture = (over: Partial<WeeklyReport> = {}): WeeklyReport => ({
  week: '2026-W51',
  start: '2026-12-14',
  end: '2026-12-20',
  running: false,
  previousWeek: '2026-W50',
  nextWeek: '2026-W52',
  figures: {
    reviews: 48,
    activeDays: 5,
    wordsLearned: 7,
    retention: { passed: 18, reviews: 20, ratio: 0.9 },
  },
  before: {
    reviews: 31,
    activeDays: 4,
    wordsLearned: 3,
    retention: { passed: 5, reviews: 6, ratio: null },
  },
  categories: {
    weakest: { name: 'Work', passed: 6, reviews: 10, ratio: 0.6 },
    compared: 2,
    withoutCategory: 3,
  },
  articles: { correct: 15, answers: 20, ratio: 0.75 },
  ahead: {
    from: '2026-12-24',
    to: '2026-12-30',
    due: 40,
    overdue: 4,
    busiest: { date: '2026-12-26', due: 12 },
  },
  now: { leeches: 2, newCards: 6, newCardsPerDay: 20, desiredRetention: 0.9 },
  suggestion: 'articles',
  limits: { retention: 10, category: 10, comparison: 10, articles: 20 },
  ...over,
});
