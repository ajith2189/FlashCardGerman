import { describe, expect, it } from 'vitest';
import type { CardState, Rating } from '@gvs/shared';
import { getScheduler, studyDayEnd, studyDayStart } from '@gvs/study';
import {
  computeCards,
  computeHistory,
  rankForgotten,
  rankHardest,
  streaks,
} from '../../src/modules/stats/compute.js';
import { addDays, createDayKey, weekStart } from '../../src/modules/stats/days.js';
import { answersFromLog, type Answer, type LogEvent } from '../../src/modules/stats/history.js';

const TZ = 'Europe/Berlin';

describe('study-day keys around clock changes', () => {
  /** The definition, asked for every instant: the local date, or the day before while the local hour is too early. */
  const slowKey = (timeZone: string, start: number) => {
    const format = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
    });
    return (at: Date) => {
      const p = Object.fromEntries(format.formatToParts(at).map((x) => [x.type, +x.value]));
      const back = p.hour! < start ? 1 : 0;
      return new Date(Date.UTC(p.year!, p.month! - 1, p.day! - back)).toISOString().slice(0, 10);
    };
  };
  it.each([
    ['Europe/Berlin', 4],
    ['America/New_York', 0],
    ['Australia/Lord_Howe', 2],
    ['Asia/Kathmandu', 4],
    ['America/St_Johns', 1],
    ['Pacific/Kiritimati', 5],
  ])('%s, day starts at %i', (zone, start) => {
    const [fast, slow] = [createDayKey(zone, start), slowKey(zone, start)];
    const wrong: string[] = [];
    // The weeks around the clock changes of both hemispheres, every 15 minutes.
    for (const from of ['2026-03-05', '2026-03-26', '2026-10-01', '2026-10-22'])
      for (let i = 0; i < 96 * 12; i++) {
        const at = new Date(Date.parse(from) + i * 900_000 + 61_000);
        if (fast(at) !== slow(at)) wrong.push(at.toISOString());
      }
    expect(wrong).toEqual([]);
  });
});

describe('study-day keys', () => {
  it('put an answer before the day-start hour on the previous day', () => {
    const key = createDayKey(TZ, 4);
    expect(key(new Date('2026-01-10T02:59:59Z'))).toBe('2026-01-09'); // 03:59:59 in Berlin
    expect(key(new Date('2026-01-10T03:00:00Z'))).toBe('2026-01-10'); // 04:00:00 in Berlin
  });

  it.each([
    ['Europe/Berlin', 4],
    ['Europe/Berlin', 0],
    ['America/New_York', 4],
    ['Asia/Kolkata', 5],
    ['Australia/Lord_Howe', 4],
    ['not/a-zone', 4],
  ])('agree with the @gvs/study day windows across both DST changes (%s, %i h)', (tz, hour) => {
    const key = createDayKey(tz, hour);
    for (const from of ['2026-03-01T00:07:00Z', '2026-10-01T00:07:00Z']) {
      for (let h = 0; h < 45 * 24; h++) {
        const at = new Date(new Date(from).getTime() + h * 3600_000);
        const start = studyDayStart(at, tz, hour);
        const end = studyDayEnd(at, tz, hour);
        expect(key(start)).toBe(key(at));
        expect(key(new Date(end.getTime() - 1))).toBe(key(at));
        expect(key(end)).toBe(addDays(key(at), 1));
      }
    }
  });

  it('makes the 23-hour and the 25-hour day exactly one day', () => {
    const key = createDayKey(TZ, 4);
    const hours = (day: string, from: string) => {
      let n = 0;
      for (let h = 0; h < 96; h++)
        if (key(new Date(new Date(from).getTime() + h * 3600_000)) === day) n += 1;
      return n;
    };
    // The clocks change at 02:00/03:00, before the 04:00 day start: the study day of the 28th / 24th is affected.
    expect(hours('2026-03-28', '2026-03-27T00:30:00Z')).toBe(23);
    expect(hours('2026-10-24', '2026-10-23T00:30:00Z')).toBe(25);
    expect(hours('2026-03-29', '2026-03-27T00:30:00Z')).toBe(24);
  });

  it('starts weeks on Monday', () => {
    expect(weekStart('2026-12-24')).toBe('2026-12-21');
    expect(weekStart('2026-12-21')).toBe('2026-12-21');
    expect(weekStart('2026-12-27')).toBe('2026-12-21');
    expect(weekStart('2027-01-01')).toBe('2026-12-28');
  });
});

describe('streaks', () => {
  const days = (...d: string[]) => new Set(d);
  it('stay alive while today is still open and end after a missed day', () => {
    const s = days('2026-03-27', '2026-03-28', '2026-03-29');
    expect(streaks(s, '2026-03-29')).toMatchObject({ current: 3, longest: 3 });
    expect(streaks(s, '2026-03-30')).toMatchObject({ current: 3, longest: 3 });
    expect(streaks(s, '2026-03-31')).toMatchObject({ current: 0, longest: 3 });
    expect(streaks(days(), '2026-03-31')).toMatchObject({ current: 0, longest: 0 });
  });
  it('reports the longest run separately', () => {
    expect(
      streaks(days('2026-01-01', '2026-01-02', '2026-01-03', '2026-01-10'), '2026-01-10'),
    ).toMatchObject({ current: 1, longest: 3 });
  });
});

let seq = 0;
const event = (
  at: string,
  rating: Rating | null,
  before: CardState | null,
  after: CardState | null,
  over: Partial<LogEvent> = {},
): LogEvent => ({
  id: String(seq++).padStart(6, '0'),
  cardId: 'c1',
  noteId: 'n1',
  kind: 'review',
  rating,
  reviewedAt: new Date(at),
  receivedAt: new Date(at),
  durationMs: 1000,
  stateBefore: before,
  stateAfter: after,
  undone: false,
  ...over,
});

describe('answersFromLog', () => {
  it('trusts snapshots of an orderly log', async () => {
    const log = [
      event('2026-01-01T10:00:00Z', 'easy', 'new', 'review'),
      event('2026-01-10T10:00:00Z', 'good', 'review', 'review'),
    ];
    const a = answersFromLog(log, new Map(), await getScheduler());
    expect(a.map((x) => x.stateBefore)).toEqual(['new', 'review']);
  });

  it('replays a card whose first answer arrived late, so the day of the first contact is right', async () => {
    // Device B was online on the 10th; device A uploads the answer of the 1st on the 11th.
    const log = [
      event('2026-01-10T10:00:00Z', 'good', 'new', 'learning'),
      event('2026-01-01T10:00:00Z', 'easy', 'learning', 'review', {
        receivedAt: new Date('2026-01-11T10:00:00Z'),
      }),
    ];
    const a = answersFromLog(log, new Map(), await getScheduler());
    expect(a.map((x) => [x.at.toISOString().slice(0, 10), x.stateBefore])).toEqual([
      ['2026-01-01', 'new'],
      ['2026-01-10', 'review'],
    ]);
  });

  it('drops undone answers and corrects the states after them', async () => {
    const log = [
      event('2026-01-01T10:00:00Z', 'easy', 'new', 'review', { undone: true }),
      event('2026-01-05T10:00:00Z', 'again', 'review', 'relearning'),
    ];
    const a = answersFromLog(log, new Map(), await getScheduler());
    expect(a).toHaveLength(1);
    expect(a[0]!.stateBefore).toBe('new');
  });

  it('starts again at "new" after a manual reset', async () => {
    const log = [
      event('2026-01-01T10:00:00Z', 'easy', 'new', 'review'),
      event('2026-01-02T10:00:00Z', null, 'review', 'new', { kind: 'manual_reset' }),
      event('2026-01-03T10:00:00Z', 'good', 'new', 'learning'),
    ];
    const a = answersFromLog(log, new Map(), await getScheduler());
    expect(a.map((x) => x.stateBefore)).toEqual(['new', 'new']);
  });
});

const answer = (at: string, over: Partial<Answer> = {}): Answer => ({
  cardId: 'c1',
  noteId: 'n1',
  imported: false,
  rating: 'good',
  at: new Date(at),
  durationMs: null,
  stateBefore: 'review',
  stateAfter: 'review',
  ...over,
});

describe('computeHistory (hand-counted fixture)', () => {
  const key = createDayKey(TZ, 4);

  it('counts days, weeks, retention, time and vocabulary', () => {
    const answers = [
      // Saturday 28 March 2026; the last one is at 03:30 CEST on the 29th, still the study day of the 28th.
      answer('2026-03-28T09:00:00Z', { stateBefore: 'new', durationMs: 4_000 }),
      answer('2026-03-28T09:10:00Z', { stateBefore: 'learning', rating: 'again' }),
      answer('2026-03-29T01:30:00Z', { noteId: 'n2', cardId: 'c2', durationMs: 600_000 }),
      // Monday 30 March.
      ...Array.from({ length: 10 }, (_, i) =>
        answer(`2026-03-30T10:${10 + i}:00Z`, { rating: i < 2 ? 'again' : 'hard' }),
      ),
    ];
    const h = computeHistory(answers, key, '2026-03-31');
    const day = (d: string) => h.days.find((x) => x.date === d)!;
    expect(h.days).toHaveLength(365);
    expect(day('2026-03-28')).toEqual({
      date: '2026-03-28',
      reviews: 3,
      correct: 2,
      retentionReviews: 1,
      retentionPassed: 1,
      retention: null, // one answer is not a percentage
      studyMs: 64_000, // 4 s plus an interrupted answer capped at 60 s
      newCards: 1,
      words: 2,
    });
    expect(day('2026-03-29').reviews).toBe(0);
    expect(day('2026-03-30')).toMatchObject({ reviews: 10, correct: 8, retention: 0.8, words: 2 });
    expect(h.weeks.at(-1)).toMatchObject({ start: '2026-03-30', reviews: 10, retention: 0.8 });
    expect(h.weeks.at(-2)).toMatchObject({ start: '2026-03-23', reviews: 3, retention: null });
    expect(h.retention30).toEqual({ passed: 9, reviews: 11, ratio: null }); // below 20
    expect(h.time).toEqual({ totalMs: 64_000, timedReviews: 2, cappedReviews: 1 });
    expect(h.streak).toMatchObject({ current: 1, longest: 1 });
    expect(h.firstReviewDay).toBe('2026-03-28');
  });

  it('does not count an answer from a clock that runs ahead before its day', () => {
    const h = computeHistory([answer('2026-04-01T10:00:00Z')], key, '2026-03-31');
    expect(h.totalReviews).toBe(0);
    expect(h.firstReviewDay).toBeNull();
  });

  it('keeps words started before the visible year in the growth curve', () => {
    const h = computeHistory([answer('2024-01-01T10:00:00Z')], key, '2026-03-31');
    expect(h.days[0]!.words).toBe(1);
  });
});

describe('rankings', () => {
  const w = (noteId: string, reviews: number, again: number, lapses: number) => ({
    noteId,
    reviews,
    again,
    lapses,
  });
  it('need enough answers for "hardest" and at least one lapse for "most forgotten"', () => {
    const words = [w('a', 4, 4, 1), w('b', 10, 5, 0), w('c', 5, 1, 1), w('d', 20, 4, 3)];
    expect(rankHardest(words).map((x) => x.noteId)).toEqual(['b', 'd', 'c']);
    expect(rankForgotten(words).map((x) => x.noteId)).toEqual(['d', 'a', 'c']);
  });
});

describe('computeCards', () => {
  it('sorts cards into stages and due days', () => {
    const c = (state: CardState, due: string, scheduledDays = 0, over = {}) => ({
      noteId: 'n',
      state,
      due: new Date(due),
      scheduledDays,
      suspended: false,
      isLeech: false,
      ...over,
    });
    const r = computeCards(
      [
        c('new', '2026-03-01T10:00:00Z'),
        c('learning', '2026-03-28T10:00:00Z'),
        c('review', '2026-03-20T10:00:00Z', 20), // overdue
        c('review', '2026-03-29T01:30:00Z', 21), // 03:30 on the 29th is still today
        c('review', '2026-03-29T02:00:00Z', 5), // 04:00 on the 29th is tomorrow
        c('review', '2026-04-26T10:00:00Z', 30), // last forecast day
        c('review', '2026-04-27T10:00:00Z', 30), // beyond the forecast
        c('review', '2026-03-20T10:00:00Z', 5, { suspended: true, isLeech: true }),
      ],
      createDayKey(TZ, 4),
      '2026-03-28',
    );
    expect(r.stages).toEqual({ new: 1, learning: 1, young: 3, mature: 3 });
    expect(r).toMatchObject({ suspended: 1, leeches: 1, overdue: 1, dueToday: 3 });
    expect(r.forecast).toHaveLength(30);
    expect(r.forecast[1]).toEqual({ date: '2026-03-29', due: 1 });
    expect(r.forecast[29]).toEqual({ date: '2026-04-26', due: 1 });
  });
});
