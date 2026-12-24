/** Test data only: a consistent StatsDetails with 365 days ending on 24 December 2026. */
import type { DayStats, StatsDetails } from './api';

const addDays = (key: string, n: number) => {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const TODAY = '2026-12-24';
const none = {
  reviews: 0,
  correct: 0,
  retentionReviews: 0,
  retentionPassed: 0,
  retention: null,
  studyMs: 0,
};

export function statsFixture(over: Partial<StatsDetails> = {}): StatsDetails {
  const days: DayStats[] = Array.from({ length: 365 }, (_, i) => ({
    date: addDays(TODAY, i - 364),
    ...none,
    newCards: 0,
    words: 0,
  }));
  days[363] = {
    ...days[363]!,
    reviews: 12,
    correct: 9,
    retentionReviews: 10,
    retentionPassed: 8,
    retention: 0.8,
    studyMs: 90_000,
    newCards: 2,
    words: 2,
  };
  days[364] = { ...days[364]!, reviews: 1, correct: 1, retentionReviews: 1, words: 2 };
  return {
    summary: {
      streakDays: 2,
      longestStreakDays: 5,
      reviewsToday: 1,
      newToday: 0,
      totalNotes: 3,
      totalCards: 4,
      retention: null,
      daily: [],
      forecast: Array.from({ length: 30 }, (_, i) => ({
        date: addDays(TODAY, i),
        due: i === 0 ? 3 : i === 9 ? 4 : 0,
      })),
      byState: { new: 1, learning: 1, young: 1, mature: 1 },
      byLevel: { A1: 2, unknown: 1 },
    },
    today: TODAY,
    timeZone: 'Europe/Berlin',
    dayStartHour: 4,
    firstReviewDay: '2026-12-23',
    totalReviews: 13,
    importedReviews: 0,
    cards: { new: 1, learning: 1, young: 1, mature: 1, suspended: 0, leeches: 1 },
    dueToday: 3,
    overdue: 2,
    notesWithEstimatedLevel: 1,
    retention30: { passed: 8, reviews: 11, ratio: null },
    time: { totalMs: 90_000, timedReviews: 12, cappedReviews: 1 },
    days,
    weeks: Array.from({ length: 53 }, (_, i) => ({
      start: addDays('2026-12-21', (i - 52) * 7),
      ...none,
      ...(i === 52 ? { reviews: 13, correct: 10, retentionReviews: 11, retentionPassed: 8 } : {}),
      retention: i === 52 ? 8 / 11 : null,
      activeDays: i === 52 ? 2 : 0,
    })),
    hardest: [
      {
        noteId: 'n1',
        deckId: 'd1',
        german: 'Brot',
        english: 'bread',
        article: 'das',
        reviews: 9,
        again: 5,
        lapses: 2,
      },
    ],
    mostForgotten: [],
    leeches: [],
    limits: {
      retention30: 20,
      retentionWeek: 10,
      retentionDay: 5,
      hardest: 5,
      matureDays: 21,
      answerCapMs: 60_000,
    },
    ...over,
  };
}
