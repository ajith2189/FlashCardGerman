import { describe, expect, it, vi } from 'vitest';
import type { ReviewResult, StudyCard, SubmitReview } from '@gvs/shared';
import { ApiError } from '../api';
import { formatInterval } from './format';
import { ReviewSender, type ReviewTransport } from './review-sender';
import { initSession, ratingCounts, sessionReducer } from './session';
import { isHorizontalDrag, previewRatingForDrag, ratingForSwipe, swipeDirection } from './swipe';
import { uuidv7 } from './uuidv7';

describe('uuidv7', () => {
  it('has version 7, variant 10 and sorts by time', () => {
    const a = uuidv7(1_700_000_000_000);
    const b = uuidv7(1_700_000_000_001);
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(a < b).toBe(true);
    expect(a.slice(0, 13).replace('-', '')).toBe(
      (1_700_000_000_000).toString(16).padStart(12, '0'),
    );
  });

  it('is unique for the same millisecond', () => {
    const ids = new Set(Array.from({ length: 200 }, () => uuidv7(1_700_000_000_000)));
    expect(ids.size).toBe(200);
  });
});

describe('formatInterval', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const at = (ms: number) => new Date(now.getTime() + ms).toISOString();
  it('formats minutes, hours, days, months, years', () => {
    expect(formatInterval(at(20_000), now)).toBe('<1 min');
    expect(formatInterval(at(10 * 60_000), now)).toBe('10 min');
    expect(formatInterval(at(5 * 3600_000), now)).toBe('5 h');
    expect(formatInterval(at(3 * 86_400_000), now)).toBe('3 d');
    expect(formatInterval(at(60 * 86_400_000), now)).toBe('2 mo');
    expect(formatInterval(at(500 * 86_400_000), now)).toBe('1.4 y');
  });
});

describe('swipe', () => {
  const map = { swipeLeft: 'hard', swipeRight: 'easy' } as const;
  it('needs a horizontal drag of enough distance, or a fast flick', () => {
    expect(swipeDirection(-120, 10, 400)).toBe('left');
    expect(swipeDirection(120, -20, 400)).toBe('right');
    expect(swipeDirection(60, 0, 400)).toBeNull(); // too short and slow
    expect(swipeDirection(60, 0, 80)).toBe('right'); // short but fast
    expect(swipeDirection(120, 120, 300)).toBeNull(); // diagonal
    expect(swipeDirection(5, 0, 10)).toBeNull();
    expect(isHorizontalDrag(30, 5)).toBe(true);
  });

  it('maps directions through the user setting (default left = Hard, right = Easy)', () => {
    expect(ratingForSwipe('left', map)).toBe('hard');
    expect(ratingForSwipe('right', map)).toBe('easy');
    expect(ratingForSwipe('left', { swipeLeft: 'again', swipeRight: 'good' })).toBe('again');
    expect(previewRatingForDrag(-80, map)).toBe('hard');
    expect(previewRatingForDrag(10, map)).toBeNull();
  });
});

const card = (id: string): StudyCard =>
  ({ cardId: id, noteId: `n-${id}`, deckId: 'd', direction: 'en_to_de' }) as StudyCard;

describe('session reducer', () => {
  it('rates only the revealed current card, once', () => {
    let s = initSession([card('a'), card('b')]);
    s = sessionReducer(s, { type: 'rate', cardId: 'a', rating: 'good', clientReviewId: '1' });
    expect(s.answered).toHaveLength(0); // not revealed yet
    s = sessionReducer(s, { type: 'reveal' });
    s = sessionReducer(s, { type: 'rate', cardId: 'a', rating: 'good', clientReviewId: '1' });
    expect(s.queue.map((c) => c.cardId)).toEqual(['b']);
    // a second rating for the same card (swipe + button) is ignored
    const again = sessionReducer(s, {
      type: 'rate',
      cardId: 'a',
      rating: 'easy',
      clientReviewId: '2',
    });
    expect(again).toBe(s);
    expect(s.revealed).toBe(false);
  });

  it('undo puts the last answered card back, unrevealed', () => {
    let s = initSession([card('a'), card('b')]);
    s = sessionReducer(s, { type: 'reveal' });
    s = sessionReducer(s, { type: 'rate', cardId: 'a', rating: 'hard', clientReviewId: '1' });
    s = sessionReducer(s, { type: 'undo' });
    expect(s.queue.map((c) => c.cardId)).toEqual(['a', 'b']);
    expect(s.answered).toHaveLength(0);
    expect(sessionReducer(s, { type: 'undo' })).toBe(s);
  });

  it('previous / current toggle the view and block rating while viewing', () => {
    let s = initSession([card('a'), card('b')]);
    expect(sessionReducer(s, { type: 'previous' })).toBe(s);
    s = sessionReducer(s, { type: 'reveal' });
    s = sessionReducer(s, { type: 'rate', cardId: 'a', rating: 'good', clientReviewId: '1' });
    s = sessionReducer(s, { type: 'previous' });
    expect(s.viewingPrevious).toBe(true);
    s = sessionReducer(s, { type: 'reveal' });
    expect(
      sessionReducer(s, { type: 'rate', cardId: 'b', rating: 'good', clientReviewId: '2' }),
    ).toBe(s);
    expect(sessionReducer(s, { type: 'current' }).viewingPrevious).toBe(false);
  });

  it('counts ratings', () => {
    expect(
      ratingCounts([
        { card: card('a'), rating: 'good', clientReviewId: '1' },
        { card: card('b'), rating: 'good', clientReviewId: '2' },
        { card: card('c'), rating: 'again', clientReviewId: '3' },
      ]),
    ).toEqual({ again: 1, hard: 0, good: 2, easy: 0 });
  });
});

describe('ReviewSender', () => {
  const result: ReviewResult = { reviewId: 'x', duplicate: false, memory: {} as never };
  const review = (n: number): SubmitReview => ({
    clientReviewId: `00000000-0000-7000-8000-00000000000${n}`,
    cardId: `00000000-0000-4000-8000-00000000000${n}`,
    rating: 'good',
    reviewedAt: '2026-01-01T00:00:00.000Z',
  });

  it('sends events in order and empties the queue', async () => {
    const seen: string[] = [];
    const transport: ReviewTransport = {
      submitReview: async (r) => (seen.push(`r${r.clientReviewId.slice(-1)}`), result),
      undoReview: async (u) => (seen.push(`u${u.undoesClientReviewId.slice(-1)}`), result),
    };
    const sender = new ReviewSender(transport);
    await sender.send({ type: 'review', body: review(1) });
    await sender.send({ type: 'review', body: review(2) });
    await sender.send({
      type: 'undo',
      body: {
        clientReviewId: review(3).clientReviewId,
        undoesClientReviewId: review(2).clientReviewId,
        at: '2026-01-01T00:00:01.000Z',
      },
    });
    expect(seen).toEqual(['r1', 'r2', 'u2']);
    expect(sender.getSnapshot()).toEqual({ pending: 0, rejected: 0 });
  });

  it('keeps an event in memory and retries after a network failure, resending the same id', async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    let fail = true;
    const transport: ReviewTransport = {
      submitReview: async (r) => {
        calls.push(r.clientReviewId);
        if (fail) throw new TypeError('Failed to fetch');
        return result;
      },
      undoReview: async () => result,
    };
    const sender = new ReviewSender(transport, () => 1000);
    await sender.send({ type: 'review', body: review(1) });
    expect(sender.getSnapshot().pending).toBe(1);
    expect(sender.pendingCardIds().size).toBe(1);
    fail = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toBe(calls[1]);
    expect(sender.getSnapshot().pending).toBe(0);
    vi.useRealTimers();
  });

  it('retries server errors but drops a refused event and reports it', async () => {
    const transport: ReviewTransport = {
      submitReview: async () => {
        throw new ApiError(404, { title: 'Not Found' });
      },
      undoReview: async () => result,
    };
    const sender = new ReviewSender(transport);
    await sender.send({ type: 'review', body: review(1) });
    expect(sender.getSnapshot()).toEqual({ pending: 0, rejected: 1 });
  });
});
