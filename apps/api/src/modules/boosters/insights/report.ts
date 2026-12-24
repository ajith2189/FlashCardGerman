/**
 * The weekly report as a pure function. Every figure comes from the functions behind the statistics page
 * (modules/stats), so both always agree; nothing is stored.
 */
import type { SuggestionKind, WeeklyReport } from '@gvs/shared';
import {
  LIMITS,
  computeCards,
  computeHistory,
  learnedOn,
  ratioOf,
  type CardRow,
} from '../../stats/compute.js';
import { addDays, isoWeekOf, weekStart } from '../../stats/days.js';
import type { Answer } from '../../stats/history.js';
import { MIN_OVERALL } from '../practice/articles.js';

export const REPORT_LIMITS: WeeklyReport['limits'] = {
  retention: LIMITS.retentionWeek,
  category: LIMITS.retentionWeek,
  comparison: LIMITS.retentionWeek,
  articles: MIN_OVERALL,
};

export const RULES = {
  /** A week ahead is "heavy" from this many due reviews, if it is also twice as much as the user did lately. */
  heavyDue: 50,
  heavyFactor: 2,
  /** Article trainer: below this share of right answers more practice is suggested. */
  articleTarget: 0.8,
  /** Retention this far below the user's own target is worth a hint; less than that is noise. */
  retentionGap: 0.1,
  /** At most this many active days: suggest one more. */
  fewDays: 3,
} as const;

export interface ReportSettings {
  desiredRetention: number;
  newCardsPerDay: number;
  articleTrainer: boolean;
  leechRescue: boolean;
}

export interface ReportInput {
  /** Monday of the week to report; not after `today`. */
  monday: string;
  today: string;
  dayKey: (at: Date) => string;
  answers: readonly Answer[];
  /** Category of each word; null or missing: the user has not set one. */
  categoryOf: ReadonlyMap<string, string | null>;
  cards: readonly CardRow[];
  /** Answers of the article trainer. */
  articleAnswers: readonly { at: Date; correct: boolean }[];
  settings: ReportSettings;
}

type Facts = Pick<
  WeeklyReport,
  'running' | 'figures' | 'categories' | 'articles' | 'ahead' | 'now'
> & {
  totalCards: number;
  dueToday: number;
  /** The larger number of reviews of this week and the week before. */
  usualReviews: number;
};

/**
 * Exactly one suggestion: the first rule that applies. The order goes from "cannot study at all" over what will hurt
 * soon to fine-tuning; the last rule always applies. A tool that is switched off is never suggested.
 *
 *  1. first-words    no cards at all
 *  2. restart        no reviews in the week, and something to study today
 *  3. heavy-week     at least 50 reviews due in the next 7 days and more than twice what the user did in the better of
 *                    the last two weeks -> fewer new cards (only if new cards are switched on)
 *  4. articles       article trainer: enough answers in the week, fewer than 80% right
 *  5. leeches        words marked as leeches (suspended cards do not count: they were dealt with)
 *  6. weak-category  weakest category more than 10 points below the user's target retention
 *  7. low-retention  the same for the whole week -> fewer new cards (only if new cards are switched on)
 *  8. more-days      a complete week with 1 to 3 active days
 *  9. new-words      no new cards are left
 * 10. keep-going
 */
export function chooseSuggestion(f: Facts, settings: ReportSettings): SuggestionKind {
  const tooLow = (ratio: number | null) =>
    ratio !== null && ratio < settings.desiredRetention - RULES.retentionGap;
  const canSlowDown = settings.newCardsPerDay > 0;

  if (f.totalCards === 0) return 'first-words';
  if (f.figures.reviews === 0) {
    const somethingToStudy = f.dueToday > 0 || (f.now.newCards > 0 && settings.newCardsPerDay > 0);
    return somethingToStudy ? 'restart' : 'new-words';
  }
  if (
    canSlowDown &&
    f.ahead.due >= RULES.heavyDue &&
    f.ahead.due > RULES.heavyFactor * f.usualReviews
  )
    return 'heavy-week';
  if (f.articles?.ratio != null && f.articles.ratio < RULES.articleTarget) return 'articles';
  if (settings.leechRescue && f.now.leeches > 0) return 'leeches';
  if (tooLow(f.categories.weakest?.ratio ?? null)) return 'weak-category';
  if (canSlowDown && tooLow(f.figures.retention.ratio)) return 'low-retention';
  if (!f.running && f.figures.activeDays <= RULES.fewDays) return 'more-days';
  if (f.now.newCards === 0) return 'new-words';
  return 'keep-going';
}

/** Retention per category of the answers of one week, on cards that were already learned. */
function compareCategories(
  answers: readonly Answer[],
  categoryOf: ReportInput['categoryOf'],
): WeeklyReport['categories'] {
  const tally = new Map<string, { passed: number; reviews: number }>();
  let withoutCategory = 0;
  for (const a of answers) {
    if (a.stateBefore !== 'review') continue;
    const name = categoryOf.get(a.noteId);
    if (!name) {
      withoutCategory += 1;
      continue;
    }
    const t = tally.get(name) ?? { passed: 0, reviews: 0 };
    t.reviews += 1;
    if (a.rating !== 'again') t.passed += 1;
    tally.set(name, t);
  }
  const ranked = [...tally]
    .filter(([, t]) => t.reviews >= REPORT_LIMITS.category)
    .map(([name, t]) => ({ name, ...t, ratio: t.passed / t.reviews }))
    .sort((a, b) => a.ratio - b.ratio);
  // "Weakest" needs something to be weaker than; a tie for the last place has no weakest either.
  const clear = ranked.length >= 2 && ranked[0]!.ratio < ranked[1]!.ratio;
  return { weakest: clear ? ranked[0]! : null, compared: ranked.length, withoutCategory };
}

export function computeReport(input: ReportInput): WeeklyReport {
  const { monday, today, dayKey, settings } = input;
  const sunday = addDays(monday, 6);
  const running = today <= sunday;
  const end = running ? today : sunday;

  // The history as it stood at the end of that week: its last two weeks are the ones to report.
  const history = computeHistory(input.answers, dayKey, end);
  const learned = learnedOn(input.answers, dayKey);
  const figuresOf = (week: (typeof history.weeks)[number]): WeeklyReport['figures'] => ({
    reviews: week.reviews,
    activeDays: week.activeDays,
    wordsLearned: [...learned.values()].filter(
      (d) => d !== null && d <= end && weekStart(d) === week.start,
    ).length,
    retention: {
      passed: week.retentionPassed,
      reviews: week.retentionReviews,
      ratio: week.retention,
    },
  });
  const figures = figuresOf(history.weeks.at(-1)!);
  const before = figuresOf(history.weeks.at(-2)!);
  const comparable =
    !running && [figures, before].every((f) => f.reviews >= REPORT_LIMITS.comparison);

  const inWeek = (at: Date) => {
    const key = dayKey(at);
    return key >= monday && key <= end;
  };
  const quiz = input.articleAnswers.filter((a) => inWeek(a.at));
  const right = quiz.filter((a) => a.correct).length;

  const cards = computeCards(input.cards, dayKey, today);
  const next7 = cards.forecast.slice(0, 7);
  const busiest = next7.reduce((max, d) => (d.due > max.due ? d : max));

  const facts = {
    running,
    figures,
    categories: compareCategories(
      input.answers.filter((a) => inWeek(a.at)),
      input.categoryOf,
    ),
    articles: settings.articleTrainer
      ? {
          correct: right,
          answers: quiz.length,
          ratio: ratioOf(right, quiz.length, REPORT_LIMITS.articles),
        }
      : null,
    ahead: {
      from: today,
      to: next7.at(-1)!.date,
      due: next7.reduce((n, d) => n + d.due, 0),
      overdue: cards.overdue,
      busiest: busiest.due > 0 ? busiest : null,
    },
    now: {
      leeches: new Set(input.cards.filter((c) => c.isLeech && !c.suspended).map((c) => c.noteId))
        .size,
      newCards: input.cards.filter((c) => c.state === 'new' && !c.suspended).length,
      newCardsPerDay: settings.newCardsPerDay,
      desiredRetention: settings.desiredRetention,
    },
  };
  // `history` ends with this week, so the first review day is only known if it is not later than that.
  const first = history.firstReviewDay;
  return {
    week: isoWeekOf(monday),
    start: monday,
    end: sunday,
    previousWeek: first && weekStart(first) < monday ? isoWeekOf(addDays(monday, -7)) : null,
    nextWeek: running ? null : isoWeekOf(addDays(monday, 7)),
    before: comparable ? before : null,
    ...facts,
    suggestion: chooseSuggestion(
      {
        ...facts,
        totalCards: input.cards.length,
        dueToday: cards.dueToday,
        usualReviews: Math.max(figures.reviews, before.reviews),
      },
      settings,
    ),
    limits: REPORT_LIMITS,
  };
}
