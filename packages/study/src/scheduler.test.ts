import { describe, expect, it } from 'vitest';
import { getScheduler, newMemory, type ReplayEvent } from './index.js';

const t0 = new Date('2026-03-02T09:00:00.000Z');
const min = (n: number) => new Date(t0.getTime() + n * 60_000);
const day = (n: number) => new Date(t0.getTime() + n * 86_400_000);

describe('scheduler', () => {
  it('previews four ratings with increasing due dates for a new card', async () => {
    const s = await getScheduler();
    const due = s.previewDue(newMemory(t0), t0);
    const ms = (k: keyof typeof due) => new Date(due[k]).getTime();
    expect(ms('again')).toBe(t0.getTime() + 60_000);
    expect(ms('hard')).toBeGreaterThan(ms('again'));
    expect(ms('good')).toBe(t0.getTime() + 10 * 60_000);
    expect(ms('easy')).toBeGreaterThan(day(1).getTime());
  });

  it('is deterministic and does not mutate its input', async () => {
    const s = await getScheduler();
    const m = newMemory(t0);
    const copy = JSON.parse(JSON.stringify(m)) as typeof m;
    const a = s.review(m, 'good', t0);
    const b = s.review(m, 'good', t0);
    expect(a).toEqual(b);
    expect(m).toEqual(copy);
  });

  it('moves new -> learning -> review and tracks reps', async () => {
    const s = await getScheduler();
    const a = s.review(newMemory(t0), 'good', t0);
    expect(a.state).toBe('learning');
    expect(a.learningSteps).toBe(1);
    expect(a.reps).toBe(1);
    const b = s.review(a, 'good', min(10));
    expect(b.state).toBe('review');
    expect(b.scheduledDays).toBeGreaterThanOrEqual(1);
    expect(new Date(b.due).getTime()).toBeGreaterThan(min(10).getTime());
    expect(b.lastReview).toBe(min(10).toISOString());
  });

  it('a lapse moves a review card to relearning and counts the lapse', async () => {
    const s = await getScheduler();
    const rev = s.review(newMemory(t0), 'easy', t0);
    expect(rev.state).toBe('review');
    const lapsed = s.review(rev, 'again', day(10));
    expect(lapsed.state).toBe('relearning');
    expect(lapsed.lapses).toBe(1);
    expect(new Date(lapsed.due).getTime()).toBe(day(10).getTime() + 10 * 60_000);
    const back = s.review(lapsed, 'good', new Date(lapsed.due));
    expect(back.state).toBe('review');
    expect(back.lapses).toBe(1);
  });

  it('a higher desired retention gives shorter intervals', async () => {
    const lo = await getScheduler({ desiredRetention: 0.8 });
    const hi = await getScheduler({ desiredRetention: 0.95 });
    const start = lo.review(newMemory(t0), 'easy', t0);
    const a = lo.review(start, 'good', day(8));
    const b = hi.review(start, 'good', day(8));
    expect(b.scheduledDays).toBeLessThan(a.scheduledDays);
  });
});

describe('replay', () => {
  const ev = (rating: ReplayEvent['rating'], at: Date): ReplayEvent => ({
    kind: 'review',
    rating,
    reviewedAt: at,
  });

  it('equals the live result when events arrive in order', async () => {
    const s = await getScheduler();
    let live = newMemory(t0);
    live = s.review(live, 'good', t0);
    live = s.review(live, 'good', min(10));
    live = s.review(live, 'hard', day(3));
    const replayed = s.replay([ev('good', t0), ev('good', min(10)), ev('hard', day(3))], t0);
    expect(replayed).toEqual(live);
  });

  it('sorts out-of-order events by reviewedAt', async () => {
    const s = await getScheduler();
    const inOrder = s.replay([ev('good', t0), ev('good', min(10))], t0);
    const shuffled = s.replay([ev('good', min(10)), ev('good', t0)], t0);
    expect(shuffled).toEqual(inOrder);
  });

  it('an empty history is a new card', async () => {
    const s = await getScheduler();
    expect(s.replay([], t0)).toEqual(newMemory(t0));
  });

  it('manual_reset returns the card to new and later reviews start over', async () => {
    const s = await getScheduler();
    const r = s.replay(
      [ev('easy', t0), { kind: 'manual_reset', reviewedAt: day(1) }, ev('good', day(2))],
      t0,
    );
    expect(r.reps).toBe(1);
    expect(r.state).toBe('learning');
  });

  it('starts from a base state and skips events that are older than it', async () => {
    const s = await getScheduler();
    const base = s.review(newMemory(t0), 'easy', day(5));
    const later = day(20);
    expect(s.replay([ev('again', day(1)), ev('good', later)], t0, base)).toEqual(
      s.review(base, 'good', later),
    );
    expect(s.replay([], t0, base)).toEqual(base);
  });
});
