import { describe, expect, it } from 'vitest';
import { type SuggestionKind, weeklyReportSchema } from '@gvs/shared';
import {
  computeReport,
  type ReportInput,
  type ReportSettings,
} from '../../../src/modules/boosters/insights/report.js';
import { learnedOn, type CardRow } from '../../../src/modules/stats/compute.js';
import { addDays, createDayKey, isoWeekOf, mondayOf } from '../../../src/modules/stats/days.js';
import type { Answer } from '../../../src/modules/stats/history.js';

describe('ISO weeks', () => {
  it.each([
    ['2026-01-01', '2026-W01'],
    ['2025-12-29', '2026-W01'], // the week belongs to the year of its Thursday
    ['2027-01-03', '2026-W53'],
    ['2024-12-30', '2025-W01'],
    ['2026-12-24', '2026-W52'],
  ])('%s is in %s', (day, week) => expect(isoWeekOf(day)).toBe(week));

  it('go back and forth for 60 years', () => {
    for (let monday = '2001-01-01'; monday < '2061-01-01'; monday = addDays(monday, 7))
      expect(mondayOf(isoWeekOf(monday))).toBe(monday);
  });

  it('do not exist when the year has only 52', () => {
    expect(mondayOf('2026-W53')).toBe('2026-12-28');
    expect(mondayOf('2025-W53')).toBeNull();
    expect(mondayOf('2026-W00')).toBeNull();
  });
});

const MONDAY = '2026-12-14';
const TODAY = '2026-12-23'; // Wednesday of the week after
let seq = 0;
const answer = (day: string, over: Partial<Answer> = {}): Answer => ({
  cardId: 'c1',
  noteId: 'n1',
  imported: false,
  rating: 'good',
  at: new Date(Date.parse(`${day}T10:00:00Z`) + seq++ * 1000),
  durationMs: null,
  stateBefore: 'review',
  stateAfter: 'review',
  ...over,
});
/** `again` of `total` answers wrong, spread over `days` days from `from`. */
const many = (from: string, total: number, again: number, days = 5, over: Partial<Answer> = {}) =>
  Array.from({ length: total }, (_, i) =>
    answer(addDays(from, i % days), { rating: i < again ? 'again' : 'good', ...over }),
  );
const cardDue = (due: string, over: Partial<CardRow> = {}): CardRow => ({
  noteId: `n${seq++}`,
  state: 'review',
  due: new Date(`${due}T10:00:00Z`),
  scheduledDays: 5,
  suspended: false,
  isLeech: false,
  ...over,
});
const fresh = () => cardDue(TODAY, { state: 'new' });

const settings: ReportSettings = {
  desiredRetention: 0.9,
  newCardsPerDay: 20,
  articleTrainer: true,
  leechRescue: true,
};
const report = (over: Partial<Omit<ReportInput, 'settings'>> & { settings?: object } = {}) =>
  weeklyReportSchema.parse(
    computeReport({
      monday: MONDAY,
      today: TODAY,
      dayKey: createDayKey('Europe/Berlin', 4),
      answers: many(MONDAY, 20, 0),
      categoryOf: new Map(),
      cards: [fresh()],
      articleAnswers: [],
      ...over,
      settings: { ...settings, ...over.settings },
    }),
  );

describe('words learned', () => {
  const key = createDayKey('Europe/Berlin', 4);
  it('counts a word once, on the day one of its cards first reaches the review state', () => {
    const a = [
      answer('2026-12-01', { stateBefore: 'new', stateAfter: 'learning' }),
      answer('2026-12-02', { stateBefore: 'learning', stateAfter: 'review' }),
      answer('2026-12-03', { rating: 'again', stateAfter: 'relearning' }),
      answer('2026-12-04', { stateBefore: 'relearning', stateAfter: 'review' }),
      // Its reverse card does not make it another word.
      answer('2026-12-05', { cardId: 'c2', stateBefore: 'new', stateAfter: 'review' }),
      // After a reset the card starts again; the word was learned before.
      answer('2026-12-06', { stateBefore: 'new', stateAfter: 'review' }),
    ];
    expect([...learnedOn(a, key)]).toEqual([['n1', '2026-12-02']]);
  });
  it('leaves out words that were learned before the log starts, and words still being learned', () => {
    const a = [
      answer('2026-12-01', { noteId: 'imported', rating: 'again', stateAfter: 'relearning' }),
      answer('2026-12-02', { noteId: 'imported', stateBefore: 'relearning' }),
      answer('2026-12-02', { noteId: 'young', stateBefore: 'new', stateAfter: 'learning' }),
      answer('2026-12-02', { noteId: 'silent', stateBefore: 'new', stateAfter: null }),
    ];
    expect([...learnedOn(a, key)]).toEqual([['imported', null]]);
  });
});

describe('the figures of a week', () => {
  it('stop at Sunday night of the study week', () => {
    const at = (iso: string) => answer('2026-12-14', { at: new Date(iso) });
    const r = report({
      answers: [
        at('2026-12-14T02:59:59Z'), // 03:59:59 in Berlin: still Sunday
        at('2026-12-14T03:00:00Z'),
        at('2026-12-21T02:59:59Z'),
        at('2026-12-21T03:00:00Z'), // Monday 04:00
      ],
    });
    expect(r).toMatchObject({ week: '2026-W51', start: '2026-12-14', end: '2026-12-20' });
    expect(r.figures).toMatchObject({ reviews: 2, activeDays: 2 });
  });

  it('shows a retention only from 10 answers on learned cards', () => {
    const nine = report({ answers: many(MONDAY, 9, 3) });
    expect(nine.figures.retention).toEqual({ passed: 6, reviews: 9, ratio: null });
    expect(report({ answers: many(MONDAY, 10, 3) }).figures.retention.ratio).toBe(0.7);
    const steps = report({ answers: many(MONDAY, 30, 3, 5, { stateBefore: 'learning' }) });
    expect(steps.figures.retention).toEqual({ passed: 0, reviews: 0, ratio: null });
  });

  it('compares only with a week that has enough answers, and only when the week is over', () => {
    const last = addDays(MONDAY, -7);
    expect(report({ answers: [...many(last, 9, 0), ...many(MONDAY, 50, 0)] }).before).toBeNull();
    expect(report({ answers: [...many(last, 50, 0), ...many(MONDAY, 9, 0)] }).before).toBeNull();
    const both = [...many(last, 12, 6, 2), ...many(MONDAY, 10, 0)];
    expect(report({ answers: both }).before).toMatchObject({
      reviews: 12,
      activeDays: 2,
      retention: { ratio: 0.5 },
    });
    // On Friday of that week the comparison would be unfair.
    const running = report({ answers: both, today: '2026-12-18' });
    expect(running).toMatchObject({ running: true, before: null, nextWeek: null });
  });

  it('knows which other weeks can be read', () => {
    const older = many('2026-12-02', 5, 0, 1);
    expect(report({ answers: older })).toMatchObject({
      previousWeek: '2026-W50',
      nextWeek: '2026-W52',
    });
    expect(report({ answers: older, monday: '2026-11-30' }).previousWeek).toBeNull();
    expect(report({ answers: [] }).previousWeek).toBeNull();
  });
});

describe('weakest category', () => {
  const of = (noteId: string) => ({ noteId });
  const names = new Map([
    ['w', 'Work'],
    ['u', 'University'],
    ['s', 'Shopping'],
    ['x', null],
  ]);
  const weakest = (answers: Answer[]) => report({ answers, categoryOf: names }).categories;

  it('is the lowest share among categories with at least 10 answers', () => {
    const c = weakest([
      ...many(MONDAY, 10, 3, 5, of('w')),
      ...many(MONDAY, 20, 2, 5, of('u')),
      ...many(MONDAY, 9, 9, 5, of('s')), // one answer short
      ...many(MONDAY, 4, 4, 5, of('x')),
      ...many(MONDAY, 2, 2, 5, of('gone')),
      ...many(addDays(MONDAY, -7), 20, 20, 5, of('u')), // another week
    ]);
    expect(c).toEqual({
      weakest: { name: 'Work', passed: 7, reviews: 10, ratio: 0.7 },
      compared: 2,
      withoutCategory: 6,
    });
  });

  it('is not named when there is nothing to compare or no clear answer', () => {
    expect(weakest(many(MONDAY, 30, 9, 5, of('w')))).toMatchObject({ weakest: null, compared: 1 });
    const tie = [...many(MONDAY, 10, 2, 5, of('w')), ...many(MONDAY, 20, 4, 5, of('u'))];
    expect(weakest(tie)).toMatchObject({ weakest: null, compared: 2 });
  });
});

describe('the week ahead and the article trainer', () => {
  it('counts due cards of 7 days from today, leftovers included', () => {
    const cards = [
      cardDue('2026-12-01'),
      cardDue(TODAY),
      cardDue('2026-12-29'),
      cardDue('2026-12-29'),
      cardDue('2026-12-29'),
      cardDue('2026-12-30'), // day 8
      cardDue(TODAY, { suspended: true }),
      fresh(),
    ];
    expect(report({ cards }).ahead).toEqual({
      from: TODAY,
      to: '2026-12-29',
      due: 5,
      overdue: 1,
      busiest: { date: '2026-12-29', due: 3 },
    });
    expect(report().ahead).toMatchObject({ due: 0, busiest: null });
  });

  it('needs 20 article answers in the week, and disappears when the trainer is off', () => {
    const quiz = (n: number, right: number, day = MONDAY) =>
      Array.from({ length: n }, (_, i) => ({
        at: new Date(`${day}T12:00:00Z`),
        correct: i < right,
      }));
    expect(report({ articleAnswers: quiz(19, 10) }).articles).toEqual({
      correct: 10,
      answers: 19,
      ratio: null,
    });
    const enough = [...quiz(20, 15), ...quiz(40, 0, '2026-12-21')];
    expect(report({ articleAnswers: enough }).articles?.ratio).toBe(0.75);
    expect(
      report({ articleAnswers: enough, settings: { articleTrainer: false } }).articles,
    ).toBeNull();
  });
});

describe('the suggestion', () => {
  const badArticles = Array.from({ length: 20 }, (_, i) => ({
    at: new Date(`${MONDAY}T12:00:00Z`),
    correct: i < 15,
  }));
  const due = (n: number) => Array.from({ length: n }, () => cardDue('2026-12-24'));
  const leech = () => cardDue('2027-02-01', { isLeech: true });
  const names = new Map([
    ['w', 'Work'],
    ['u', 'University'],
  ]);
  const weakWork = [
    ...many(MONDAY, 10, 3, 5, { noteId: 'w' }),
    ...many(MONDAY, 40, 0, 5, { noteId: 'u' }),
  ];
  // Everything at once, so that each rule has to win against all later ones.
  const everything = {
    answers: weakWork,
    categoryOf: names,
    articleAnswers: badArticles,
    cards: [...due(101), leech()],
  };

  it.each<[string, SuggestionKind, Parameters<typeof report>[0]]>([
    ['no cards', 'first-words', { cards: [], answers: [] }],
    ['an empty week with new cards', 'restart', { answers: [] }],
    ['an empty week with due cards', 'restart', { answers: [], cards: [cardDue('2026-12-01')] }],
    ['an empty week, nothing to do', 'new-words', { answers: [], cards: [cardDue('2027-02-01')] }],
    [
      'an empty week, only new cards but none allowed',
      'new-words',
      { answers: [], settings: { newCardsPerDay: 0 } },
    ],
    ['a heavy week before all others', 'heavy-week', everything],
    [
      'exactly twice as much is not heavy',
      'articles',
      { ...everything, cards: [...due(99), leech()] },
    ],
    [
      '49 due is never heavy',
      'keep-going',
      { answers: many(MONDAY, 5, 0), cards: [...due(49), fresh()] },
    ],
    [
      'no new cards: nothing to lower',
      'articles',
      { ...everything, settings: { newCardsPerDay: 0 } },
    ],
    [
      'the trainer is off',
      'leeches',
      { ...everything, cards: [leech()], settings: { articleTrainer: false } },
    ],
    [
      'trainer and leech help are off',
      'weak-category',
      {
        ...everything,
        cards: [leech()],
        settings: { articleTrainer: false, leechRescue: false },
      },
    ],
    [
      'suspended leeches were dealt with',
      'keep-going',
      { cards: [fresh(), cardDue('2027-02-01', { isLeech: true, suspended: true })] },
    ],
    ['low retention', 'low-retention', { answers: many(MONDAY, 20, 5) }],
    ['within ten points of the target', 'keep-going', { answers: many(MONDAY, 20, 4) }],
    ['too few answers for a retention', 'keep-going', { answers: many(MONDAY, 9, 9) }],
    ['three active days', 'more-days', { answers: many(MONDAY, 20, 0, 3) }],
    ['four active days', 'keep-going', { answers: many(MONDAY, 20, 0, 4) }],
    [
      'three active days of a running week',
      'keep-going',
      { answers: many(MONDAY, 20, 0, 3), today: '2026-12-17' },
    ],
    ['no new cards left', 'new-words', { cards: [cardDue('2027-02-01')] }],
    ['all is well', 'keep-going', {}],
  ])('%s: %s', (_name, kind, over) => {
    expect(report(over).suggestion).toBe(kind);
  });
});
