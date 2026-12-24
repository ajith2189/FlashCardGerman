/** All figures of the statistics page, as pure functions of the answers that count and the user's current cards. */
import type { CardState } from '@gvs/shared';
import { addDays, weekStart } from './days.js';
import type { Answer } from './history.js';
import type { StatsDetails } from './schemas.js';

export const LIMITS = {
  /** Fewest review answers for which a retention percentage is shown (30 days, one week, one day). */
  retention30: 20,
  retentionWeek: 10,
  retentionDay: 5,
  /** Fewest answers for a word to be ranked as hard. */
  hardest: 5,
  /** A review card with an interval of at least this many days is "mature" (the Anki convention). */
  matureDays: 21,
  /** Longer answers count as this much time: the learner was probably interrupted. */
  answerCapMs: 60_000,
} as const;

export const HISTORY_DAYS = 365;
export const HISTORY_WEEKS = 53;
export const FORECAST_DAYS = 30;
const TOP_WORDS = 10;

export interface CardRow {
  noteId: string;
  state: CardState;
  due: Date;
  scheduledDays: number;
  suspended: boolean;
  isLeech: boolean;
}

interface Bucket {
  reviews: number;
  correct: number;
  retentionReviews: number;
  retentionPassed: number;
  studyMs: number;
  newCards: number;
  newWords: number;
}
const emptyBucket = (): Bucket => ({
  reviews: 0,
  correct: 0,
  retentionReviews: 0,
  retentionPassed: 0,
  studyMs: 0,
  newCards: 0,
  newWords: 0,
});

const ratioOf = (passed: number, total: number, min: number) =>
  total >= min ? passed / total : null;

/** Consecutive days with at least one answer. A streak stays alive until a whole day is missed. */
export function streaks(activeDays: ReadonlySet<string>, today: string) {
  let longest = 0;
  for (const day of activeDays) {
    if (activeDays.has(addDays(day, -1))) continue;
    let n = 1;
    while (activeDays.has(addDays(day, n))) n += 1;
    longest = Math.max(longest, n);
  }
  let current = 0;
  let day = activeDays.has(today) ? today : addDays(today, -1);
  while (activeDays.has(day)) {
    current += 1;
    day = addDays(day, -1);
  }
  return { current, longest };
}

export interface WordCounts {
  noteId: string;
  reviews: number;
  again: number;
  lapses: number;
}

export function computeHistory(
  allAnswers: readonly Answer[],
  dayKey: (at: Date) => string,
  today: string,
) {
  // A device clock may run ahead (the API accepts up to 24 h): such an answer appears once its day has come.
  const answers = allAnswers.filter((a) => dayKey(a.at) <= today);
  const buckets = new Map<string, Bucket>();
  const words = new Map<string, WordCounts>();
  let timedReviews = 0;
  let cappedReviews = 0;
  let totalMs = 0;
  let importedReviews = 0;

  for (const a of answers) {
    const key = dayKey(a.at);
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = emptyBucket()));
    let w = words.get(a.noteId);
    if (!w) {
      words.set(a.noteId, (w = { noteId: a.noteId, reviews: 0, again: 0, lapses: 0 }));
      b.newWords += 1;
    }
    const again = a.rating === 'again';
    b.reviews += 1;
    w.reviews += 1;
    if (again) w.again += 1;
    else b.correct += 1;
    if (a.stateBefore === 'new') b.newCards += 1;
    if (a.stateBefore === 'review') {
      b.retentionReviews += 1;
      if (again) w.lapses += 1;
      else b.retentionPassed += 1;
    }
    if (a.imported) importedReviews += 1;
    if (a.durationMs !== null) {
      const ms = Math.min(a.durationMs, LIMITS.answerCapMs);
      if (ms < a.durationMs) cappedReviews += 1;
      timedReviews += 1;
      totalMs += ms;
      b.studyMs += ms;
    }
  }

  const firstDay = addDays(today, 1 - HISTORY_DAYS);
  let wordsSoFar = 0;
  for (const [key, b] of buckets) if (key < firstDay) wordsSoFar += b.newWords;
  const days: StatsDetails['days'] = [];
  for (let i = 0; i < HISTORY_DAYS; i++) {
    const date = addDays(firstDay, i);
    const { newWords, ...b } = buckets.get(date) ?? emptyBucket();
    wordsSoFar += newWords;
    days.push({
      date,
      ...b,
      retention: ratioOf(b.retentionPassed, b.retentionReviews, LIMITS.retentionDay),
      words: wordsSoFar,
    });
  }

  const byWeek = new Map<string, Bucket & { activeDays: number }>();
  for (const [key, b] of buckets) {
    const start = weekStart(key);
    const w = byWeek.get(start) ?? { ...emptyBucket(), activeDays: 0 };
    for (const k of Object.keys(b) as (keyof Bucket)[]) w[k] += b[k];
    w.activeDays += 1;
    byWeek.set(start, w);
  }
  const lastWeek = weekStart(today);
  const weeks: StatsDetails['weeks'] = [];
  for (let i = HISTORY_WEEKS - 1; i >= 0; i--) {
    const start = addDays(lastWeek, -7 * i);
    const w = byWeek.get(start) ?? { ...emptyBucket(), activeDays: 0 };
    weeks.push({
      start,
      reviews: w.reviews,
      correct: w.correct,
      retentionReviews: w.retentionReviews,
      retentionPassed: w.retentionPassed,
      retention: ratioOf(w.retentionPassed, w.retentionReviews, LIMITS.retentionWeek),
      studyMs: w.studyMs,
      activeDays: w.activeDays,
    });
  }

  const month = days.slice(-30);
  const passed = month.reduce((n, d) => n + d.retentionPassed, 0);
  const reviews = month.reduce((n, d) => n + d.retentionReviews, 0);
  const streak = streaks(new Set(buckets.keys()), today);
  const firstReviewDay = [...buckets.keys()].reduce<string | null>(
    (min, k) => (min === null || k < min ? k : min),
    null,
  );
  return {
    totalReviews: answers.length,
    importedReviews,
    firstReviewDay,
    days,
    weeks,
    streak,
    retention30: { passed, reviews, ratio: ratioOf(passed, reviews, LIMITS.retention30) },
    time: { totalMs, timedReviews, cappedReviews },
    words,
  };
}

/** Highest share of Again first. Words with few answers are left out: one slip is not a pattern. */
export function rankHardest(words: Iterable<WordCounts>): WordCounts[] {
  return [...words]
    .filter((w) => w.reviews >= LIMITS.hardest && w.again > 0)
    .sort(
      (a, b) =>
        b.again / b.reviews - a.again / a.reviews ||
        b.again - a.again ||
        (a.noteId < b.noteId ? -1 : 1),
    )
    .slice(0, TOP_WORDS);
}

/** Most lapses first (Again on a card that had already been learned). */
export function rankForgotten(words: Iterable<WordCounts>): WordCounts[] {
  return [...words]
    .filter((w) => w.lapses > 0)
    .sort((a, b) => b.lapses - a.lapses || b.again - a.again || (a.noteId < b.noteId ? -1 : 1))
    .slice(0, TOP_WORDS);
}

/** Current cards: how many are in which stage, and when the scheduled ones come due. */
export function computeCards(
  cards: readonly CardRow[],
  dayKey: (at: Date) => string,
  today: string,
) {
  const stages = { new: 0, learning: 0, young: 0, mature: 0 };
  let suspended = 0;
  let leeches = 0;
  let overdue = 0;
  const due = new Map<string, number>();
  for (const c of cards) {
    if (c.state === 'new') stages.new += 1;
    else if (c.state !== 'review') stages.learning += 1;
    else if (c.scheduledDays >= LIMITS.matureDays) stages.mature += 1;
    else stages.young += 1;
    if (c.isLeech) leeches += 1;
    if (c.suspended) suspended += 1;
    if (c.suspended || c.state === 'new') continue;
    const key = dayKey(c.due);
    if (key < today) overdue += 1;
    const day = key < today ? today : key;
    due.set(day, (due.get(day) ?? 0) + 1);
  }
  const forecast = Array.from({ length: FORECAST_DAYS }, (_, i) => {
    const date = addDays(today, i);
    return { date, due: due.get(date) ?? 0 };
  });
  return { stages, suspended, leeches, overdue, dueToday: forecast[0]!.due, forecast };
}
