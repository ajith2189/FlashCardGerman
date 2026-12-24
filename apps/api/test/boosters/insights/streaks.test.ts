import { describe, expect, it } from 'vitest';
import { computeHistory, streaks } from '../../../src/modules/stats/compute.js';
import { addDays, createDayKey, weekStart } from '../../../src/modules/stats/days.js';
import type { Answer } from '../../../src/modules/stats/history.js';

const REST = { restDay: true };
const MONDAY = '2026-03-23';
/** "x" = studied, "." = not; the first character is `from`, the last one is today. */
const run = (pattern: string, restDay = true, from = MONDAY) =>
  streaks(
    new Set([...pattern].flatMap((c, i) => (c === 'x' ? [addDays(from, i)] : []))),
    addDays(from, pattern.length - 1),
    { restDay },
  );

describe('one rest day per ISO week (patterns start on a Monday)', () => {
  it.each([
    // [pattern, current, longest, rest days in the current streak, used this week]
    ['xxx', 3, 3, 0, false],
    ['xx.x', 3, 3, 1, true], // the rest day itself is not counted
    ['xx.', 2, 2, 0, false], // today is still open and uses nothing
    ['xx..', 2, 2, 1, true], // yesterday was the rest day, today is open
    ['xx...', 0, 2, 0, true], // two missed days: over
    ['x.x.x', 1, 2, 0, true], // two missed days apart break it as well
    ['x.x.', 2, 2, 1, true],
    ['x.x..', 0, 2, 0, true],
    ['x.xxxxxxx.x', 9, 9, 2, true], // a new week, a new rest day
    ['xxxxxx..x', 7, 7, 2, true], // Sunday and Monday belong to two weeks
    ['xxxxxx...x', 1, 6, 0, true], // Sunday, Monday and Tuesday do not
    ['xxxxx..x', 1, 5, 0, false], // Saturday and Sunday are the same week
    ['....x.x', 2, 2, 1, true], // days before a streak use nothing
    ['', 0, 0, 0, false],
    ['...', 0, 0, 0, false],
  ])('%s', (pattern, current, longest, rests, used) => {
    const s = run(pattern);
    expect(s).toMatchObject({ current, longest });
    expect(s.restDays).toHaveLength(rests);
    expect(s.usedThisWeek !== null).toBe(used);
  });

  it('names the rest days', () => {
    expect(run('x.xxxxxxx.x')).toMatchObject({
      restDays: ['2026-03-24', '2026-04-01'],
      usedThisWeek: '2026-04-01',
    });
  });

  it('follows ISO weeks over the turn of the year', () => {
    // 2026-12-28 is the Monday of week 53, which ends on Sunday 3 January 2027.
    expect(run('xx.xx.x', true, '2026-12-28').current).toBe(1);
    expect(run('xx.xxxx.x', true, '2026-12-28')).toMatchObject({
      current: 7,
      restDays: ['2026-12-30', '2027-01-04'],
    });
  });
});

/** The rule before rest days existed, copied from the statistics stream. */
function plainStreaks(activeDays: ReadonlySet<string>, today: string) {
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

/** The rule in the simplest possible form: walk over every day with plain numbers. Day 0 is a Monday. */
function reference(active: boolean[], offset: number) {
  let length = 0;
  let longest = 0;
  const weeksUsed = new Set<number>();
  for (let i = 0; i < active.length; i++) {
    const week = Math.floor((i + offset) / 7);
    if (active[i]) length += 1;
    else if (i === active.length - 1)
      break; // today is open
    else if (length > 0 && !weeksUsed.has(week)) weeksUsed.add(week);
    else length = 0;
    longest = Math.max(longest, length);
  }
  return { current: length, longest };
}

describe('every pattern of 15 days', () => {
  it(
    'matches the reference, and nothing changes while the setting is off',
    { timeout: 120_000 },
    () => {
      const N = 15;
      const keys = Array.from({ length: N + 7 }, (_, i) => addDays(MONDAY, i));
      const wrong: string[] = [];
      // Two weekdays cover a week border at different places; seven would take too long here.
      for (const offset of [0, 4]) {
        const today = keys[offset + N - 1]!;
        for (let mask = 0; mask < 1 << N; mask++) {
          const active = Array.from({ length: N }, (_, i) => Boolean(mask & (1 << i)));
          const days = new Set(active.flatMap((a, i) => (a ? [keys[offset + i]!] : [])));
          const on = streaks(days, today, REST);
          const off = streaks(days, today);
          const ref = reference(active, offset);
          const old = plainStreaks(days, today);
          const note = `${offset}:${active.map((a) => (a ? 'x' : '.')).join('')}`;
          if (on.current !== ref.current || on.longest !== ref.longest) wrong.push(`on ${note}`);
          if (off.current !== old.current || off.longest !== old.longest) wrong.push(`off ${note}`);
          if (off.restDays.length > 0 || off.usedThisWeek !== null) wrong.push(`off rest ${note}`);
          // Resting can only help.
          if (on.current < off.current || on.longest < off.longest) wrong.push(`worse ${note}`);
          // At most one rest day per week, each a missed day inside the streak.
          const weeks = new Set(on.restDays.map(weekStart));
          if (weeks.size !== on.restDays.length || on.restDays.some((d) => days.has(d)))
            wrong.push(`rest days ${note}`);
          if (on.current === 0 && on.restDays.length > 0) wrong.push(`rest without streak ${note}`);
        }
      }
      expect(wrong.slice(0, 5)).toEqual([]);
    },
  );
});

describe('from answers to rest days', () => {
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
  const streakOf = (answers: Answer[], today: string, tz = 'Europe/Berlin', hour = 4) =>
    computeHistory(answers, createDayKey(tz, hour), today, REST).streak;

  it('puts an answer after midnight into the old week when the day starts at 4', () => {
    // Studied Fri, Sat; then on Monday 02:30 in Berlin, which is still Sunday's study day.
    const answers = ['2026-03-20T10:00:00Z', '2026-03-21T10:00:00Z', '2026-03-23T01:30:00Z'].map(
      (at) => answer(at),
    );
    expect(streakOf(answers, '2026-03-23')).toMatchObject({ current: 3, restDays: [] });
    // With a day start at 0:00 the same answer is Monday's, and Sunday was the rest day of the old week.
    expect(streakOf(answers, '2026-03-23', 'Europe/Berlin', 0)).toMatchObject({
      current: 3,
      restDays: ['2026-03-22'],
      usedThisWeek: null,
    });
  });

  it.each([
    // Clocks go forward on Sunday 29 March and back on Sunday 25 October 2026.
    ['2026-03-27', '2026-03-29', '2026-03-31'],
    ['2026-10-23', '2026-10-25', '2026-10-27'],
  ])('counts one rest day over a clock change (from %s)', (first, rest, today) => {
    // 23:30 UTC is after midnight in Berlin, close to the changed hour.
    const answers = [0, 1, 3, 4].map((i) => addDays(first, i)).map((d) => answer(`${d}T23:30:00Z`));
    expect(streakOf(answers, today)).toMatchObject({ current: 4, restDays: [rest] });
    expect(streakOf(answers, today, 'America/New_York')).toMatchObject({ current: 4 });
  });

  it('includes imported answers and ignores answers dated in the future', () => {
    const answers = [
      answer('2019-05-06T10:00:00Z', { imported: true }),
      answer('2019-05-08T10:00:00Z', { imported: true }),
      answer('2019-05-09T10:00:00Z', { imported: true }),
      answer('2026-03-23T10:00:00Z'),
      answer('2026-03-25T10:00:00Z'), // a device clock that is ahead
    ];
    expect(streakOf(answers, '2026-03-24')).toEqual({
      current: 1,
      longest: 3,
      restDays: [],
      usedThisWeek: null,
    });
  });
});
