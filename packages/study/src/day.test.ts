import { describe, expect, it } from 'vitest';
import {
  isLeech,
  leechAfter,
  isStudyable,
  remainingAllowance,
  spreadSiblings,
  studyDayEnd,
  studyDayStart,
} from './index.js';

describe('study day', () => {
  it('starts at 04:00 local time (Berlin, winter = UTC+1)', () => {
    const now = new Date('2026-01-15T10:00:00Z');
    expect(studyDayStart(now, 'Europe/Berlin', 4).toISOString()).toBe('2026-01-15T03:00:00.000Z');
    expect(studyDayEnd(now, 'Europe/Berlin', 4).toISOString()).toBe('2026-01-16T03:00:00.000Z');
  });

  it('before the start hour it is still the previous study day', () => {
    const now = new Date('2026-01-15T01:30:00Z'); // 02:30 Berlin
    expect(studyDayStart(now, 'Europe/Berlin', 4).toISOString()).toBe('2026-01-14T03:00:00.000Z');
  });

  it('follows DST (summer = UTC+2) and has 23/25 hour days at the switch', () => {
    const summer = new Date('2026-07-01T12:00:00Z');
    expect(studyDayStart(summer, 'Europe/Berlin', 4).toISOString()).toBe(
      '2026-07-01T02:00:00.000Z',
    );
    const switchDay = new Date('2026-03-29T12:00:00Z'); // clocks go forward at 02:00 local
    const s = studyDayStart(switchDay, 'Europe/Berlin', 0);
    const e = studyDayEnd(switchDay, 'Europe/Berlin', 0);
    expect((e.getTime() - s.getTime()) / 3_600_000).toBe(23);
    expect(studyDayStart(switchDay, 'Europe/Berlin', 4).toISOString()).toBe(
      '2026-03-29T02:00:00.000Z',
    );
  });

  it('resolves a day start inside the skipped hour forward, west and east of UTC', () => {
    const newYork = new Date('2026-03-08T06:30:00Z'); // 01:30 local, clocks jump from 02:00 to 03:00
    expect(studyDayEnd(newYork, 'America/New_York', 2).toISOString()).toBe(
      '2026-03-08T07:00:00.000Z',
    );
    const berlin = new Date('2026-03-29T00:30:00Z'); // 01:30 local
    expect(studyDayEnd(berlin, 'Europe/Berlin', 2).toISOString()).toBe('2026-03-29T01:00:00.000Z');
  });

  it('starts at the first occurrence of an hour that is repeated', () => {
    const berlin = new Date('2026-10-25T00:30:00Z'); // 02:30 for the first time
    expect(studyDayStart(berlin, 'Europe/Berlin', 2).toISOString()).toBe(
      '2026-10-25T00:00:00.000Z',
    );
  });

  it('is one day long when it starts in the afternoon', () => {
    const now = new Date('2026-01-15T20:00:00Z');
    expect(studyDayStart(now, 'UTC', 18).toISOString()).toBe('2026-01-15T18:00:00.000Z');
    expect(studyDayEnd(now, 'UTC', 18).toISOString()).toBe('2026-01-16T18:00:00.000Z');
  });

  // Every half hour around both clock changes, every possible start hour.
  it.each([
    ['America/New_York', '2026-03-08', '2026-11-01'],
    ['America/Los_Angeles', '2026-03-08', '2026-11-01'],
    ['America/St_Johns', '2026-03-08', '2026-11-01'], // UTC-3:30
    ['Europe/London', '2026-03-29', '2026-10-25'],
    ['Europe/Berlin', '2026-03-29', '2026-10-25'],
    ['Australia/Sydney', '2026-10-04', '2026-04-05'],
    ['Australia/Lord_Howe', '2026-10-04', '2026-04-05'], // changes by 30 minutes
  ])(
    'contains now, without gaps between days, around the changes in %s',
    (zone, ...changes) => {
      for (const date of changes) {
        const from = Date.parse(`${date}T00:00:00Z`) - 12 * 3_600_000;
        for (let hour = 0; hour < 24; hour++) {
          for (let t = from; t < from + 48 * 3_600_000; t += 30 * 60_000) {
            const start = studyDayStart(new Date(t), zone, hour).getTime();
            const end = studyDayEnd(new Date(t), zone, hour).getTime();
            const at = `${zone} ${hour}:00 ${new Date(t).toISOString()}`;
            if (!(start <= t && t < end)) expect.fail(`${at} is outside its study day`);
            const hours = (end - start) / 3_600_000;
            if (hours < 23 || hours > 25) expect.fail(`${at}: day of ${hours} h`);
            if (studyDayStart(new Date(end), zone, hour).getTime() !== end)
              expect.fail(`${at}: the next day does not start at the end`);
          }
        }
      }
    },
    60_000,
  );

  it('works in UTC and falls back to UTC for an invalid zone', () => {
    const now = new Date('2026-01-15T10:00:00Z');
    expect(studyDayStart(now, 'UTC', 0).toISOString()).toBe('2026-01-15T00:00:00.000Z');
    expect(studyDayStart(now, 'Not/AZone', 4).toISOString()).toBe('2026-01-15T04:00:00.000Z');
  });

  it('computes the remaining allowance, never below zero', () => {
    const limits = { newCardsPerDay: 20, reviewsPerDay: 200 };
    expect(remainingAllowance(limits, { newDone: 5, reviewsDone: 50 })).toEqual({
      new: 15,
      review: 150,
    });
    expect(remainingAllowance(limits, { newDone: 30, reviewsDone: 500 })).toEqual({
      new: 0,
      review: 0,
    });
  });
});

describe('queue helpers', () => {
  it('flags leeches at the threshold', () => {
    expect(isLeech(7)).toBe(false);
    expect(isLeech(8)).toBe(true);
    expect(isLeech(3, 3)).toBe(true);
  });

  it('clears a leech once the card has recovered, and flags it again when it is forgotten', () => {
    const at = (state: 'review' | 'relearning', stability: number, lapses = 8) =>
      ({ state, stability, lapses }) as const;
    expect(leechAfter(false, at('relearning', 1))).toBe(true);
    expect(leechAfter(true, at('review', 20.9))).toBe(true);
    expect(leechAfter(true, at('review', 21))).toBe(false);
    expect(leechAfter(false, at('relearning', 25, 9))).toBe(true);
    // a raised threshold does not hide a word that is still weak
    expect(leechAfter(true, at('review', 5, 8), 12)).toBe(true);
    expect(leechAfter(false, at('review', 5, 7))).toBe(false);
  });

  it('skips suspended and deleted cards', () => {
    expect(isStudyable({ suspended: false })).toBe(true);
    expect(isStudyable({ suspended: true })).toBe(false);
    expect(isStudyable({ suspended: false, deletedAt: new Date() })).toBe(false);
  });

  it('spreads siblings when possible and keeps order otherwise', () => {
    const c = (id: string, noteId: string) => ({ id, noteId });
    const out = spreadSiblings([c('1', 'a'), c('2', 'a'), c('3', 'b'), c('4', 'c')]);
    expect(out.map((x) => x.id)).toEqual(['1', '3', '2', '4']);
    const forced = spreadSiblings([c('1', 'a'), c('2', 'a')]);
    expect(forced.map((x) => x.id)).toEqual(['1', '2']);
    expect(spreadSiblings([])).toEqual([]);
    // pairs must not end with a forced adjacent pair
    const pairs = spreadSiblings(
      ['a', 'a', 'b', 'b', 'c', 'c'].map((n, i) => ({ id: i, noteId: n })),
    );
    for (let i = 1; i < pairs.length; i++) expect(pairs[i]!.noteId).not.toBe(pairs[i - 1]!.noteId);
  });
});
