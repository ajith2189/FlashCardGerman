import { describe, expect, it } from 'vitest';
import {
  isLeech,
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
