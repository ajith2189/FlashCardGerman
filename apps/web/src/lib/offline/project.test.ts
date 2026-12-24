import { describe, expect, it } from 'vitest';
import { defaultUserSettings } from '@gvs/shared';
import { getScheduler, newMemory } from '@gvs/study';
import { asset, card, deck, minutes, note, reviewEvent, T0, undoEvent } from './fixtures';
import { mayStore } from './media-policy';
import { applyEvents, buildOfflineQueue, offlineAllowance } from './project';
import type { OutboxRow, Snapshot } from './types';
import type { StudyEvent } from '../study/review-sender';

const rows = (cardId: string, ...events: StudyEvent[]): OutboxRow[] =>
  events.map((event, i) => ({ seq: i + 1, id: event.body.clientReviewId, cardId, event }));
const none = () => null;

describe('applyEvents', () => {
  it('applies queued answers in order and drops undone ones', async () => {
    const s = await getScheduler();
    const start = newMemory(T0);
    const [a, b] = [reviewEvent('c', minutes(1)), reviewEvent('c', minutes(12), 'easy')];
    const both = applyEvents(s, start, rows('c', a, b), none);
    expect(both).toEqual(s.review(s.review(start, 'good', minutes(1)), 'easy', minutes(12)));
    expect(applyEvents(s, start, rows('c', a, b, undoEvent(b, minutes(13))), none)).toEqual(
      s.review(start, 'good', minutes(1)),
    );
  });

  it('restores the state from before a review the server already has', async () => {
    const s = await getScheduler();
    const before = newMemory(T0);
    const sent = reviewEvent('c', minutes(1));
    const now = s.review(before, 'good', minutes(1));
    const undo = undoEvent(sent, minutes(2));
    const find = (id: string) => (id === sent.body.clientReviewId ? before : null);
    expect(applyEvents(s, now, rows('c', undo), find)).toEqual(before);
    expect(applyEvents(s, now, rows('c', undo), none)).toEqual(now);
  });

  it('leaves merging with newer answers from another device to the server', async () => {
    const s = await getScheduler();
    const newer = s.review(newMemory(T0), 'easy', minutes(60));
    expect(applyEvents(s, newer, rows('c', reviewEvent('c', minutes(5))), none)).toEqual(newer);
  });
});

const snapshot = (over: Partial<Snapshot> = {}): Snapshot => ({
  decks: [deck('d1'), deck('d2')],
  notes: [note('n1', 'd1'), note('n2', 'd1'), note('n3', 'd2')],
  cards: [card('c1', 'n1'), card('c2', 'n2'), card('c3', 'n3')],
  media: [],
  downloads: ['d1'],
  files: [],
  outbox: [],
  history: [],
  meta: { readyAt: T0.toISOString() },
  ...over,
});

describe('buildOfflineQueue', () => {
  const build = async (s: Snapshot, deckId?: string, settings = defaultUserSettings, at = T0) =>
    buildOfflineQueue(s, settings, await getScheduler(), deckId, at);
  const ids = (q: Awaited<ReturnType<typeof build>>) => q?.cards.map((c) => c.cardId);

  it('offers downloaded decks only', async () => {
    expect(ids(await build(snapshot()))).toEqual(['c1', 'c2']);
    expect(await build(snapshot(), 'd2')).toBeNull();
    expect(await build(snapshot({ downloads: [] }))).toBeNull();
    expect(await build(snapshot({ meta: {} }))).toBeNull(); // the first download never finished
  });

  it('orders due learning, due reviews, new cards; skips suspended and future ones', async () => {
    const review = { state: 'review' as const, reps: 3, stability: 9, difficulty: 5 };
    const names = ['new', 'rev', 'learn', 'later', 'off', 'soon'];
    const s = snapshot({
      notes: names.map((n) => note(n, 'd1')),
      cards: [
        card('new', 'new'),
        card('rev', 'rev', { ...review, due: minutes(60).toISOString() }), // later today
        card('learn', 'learn', { state: 'learning', due: minutes(-1).toISOString() }),
        card('later', 'later', { ...review, due: minutes(3 * 1440).toISOString() }),
        card('off', 'off', { suspended: true }),
        card('soon', 'soon', { state: 'learning', due: minutes(5).toISOString() }),
      ],
    });
    const q = await build(s);
    expect(ids(q)).toEqual(['learn', 'rev', 'new']);
    expect(q!.counts).toEqual({ new: 1, learning: 1, review: 1 });
    expect(Object.keys(q!.cards[0]!.preview)).toHaveLength(4);
  });

  it('does not offer a card again that was answered offline, but does after an undo', async () => {
    const answer = reviewEvent('c1', minutes(-1), 'easy');
    expect(ids(await build(snapshot({ outbox: rows('c1', answer) })))).toEqual(['c2']);
    const undone = rows('c1', answer, undoEvent(answer, T0));
    expect(ids(await build(snapshot({ outbox: undone })))).toEqual(['c1', 'c2']);
  });

  it('respects the daily limits, including what was studied offline today', async () => {
    const settings = { ...defaultUserSettings, newCardsPerDay: 2 };
    const done = (at: Date, undone = false) => ({
      id: `h${at.getTime()}`,
      cardId: 'x',
      before: newMemory(T0),
      reviewedAt: at.toISOString(),
      undone,
    });
    expect(ids(await build(snapshot({ history: [done(minutes(-5))] }), 'd1', settings))).toEqual([
      'c1',
    ]);
    const history = [done(minutes(-30)), done(minutes(-5)), done(minutes(-4), true)];
    // the server counted everything up to 10 minutes ago: only the answer after that is new to it
    const meta = {
      allowance: { at: minutes(-10).toISOString(), remaining: { new: 7, review: 9 } },
    };
    expect(offlineAllowance(settings, { history, meta }, T0)).toEqual({ new: 6, review: 9 });
    // yesterday's allowance says nothing about today
    const old = {
      allowance: { at: minutes(-1440).toISOString(), remaining: { new: 0, review: 0 } },
    };
    expect(offlineAllowance(settings, { history: [], meta: old }, T0).new).toBe(2);
  });

  it('uses stored pictures and explains what is missing', async () => {
    const s = snapshot({
      notes: [
        note('n1', 'd1', { imageAssetId: 'img', audioAssetId: 'forvo' }),
        note('n2', 'd1', { imageAssetId: 'unsplash', audioAssetId: 'new' }),
      ],
      media: [
        asset('img', { type: 'image', provider: 'wikimedia-commons' }),
        asset('forvo', { licence: 'CC BY-NC-SA 3.0' }),
        asset('unsplash', { type: 'image', licence: 'Unsplash License', url: 'https://x/y' }),
        asset('new'),
      ],
      files: [
        { id: 'img', status: 'cached', bytes: 1 },
        { id: 'forvo', status: 'blocked', bytes: 0 },
        { id: 'unsplash', status: 'blocked', bytes: 0 },
      ],
    });
    const q = (await build(s))!;
    expect(q.cards.map((c) => c.note.imageUrl)).toEqual(['/api/sync/media/img', null]);
    expect(q.unavailable).toEqual({
      forvo: { type: 'audio', licence: 'CC BY-NC-SA 3.0', reason: 'licence' },
      unsplash: { type: 'image', licence: 'Unsplash License', reason: 'licence' },
      new: { type: 'audio', licence: 'CC BY 4.0', reason: 'missing' },
    });
  });
});

describe('mayStore', () => {
  it('never allows Unsplash, Forvo or an unknown licence', () => {
    expect(mayStore({ provider: 'tatoeba', licence: 'CC BY 4.0' })).toBe(true);
    expect(mayStore({ provider: 'unsplash', licence: 'Unsplash License' })).toBe(false);
    expect(mayStore({ provider: 'forvo', licence: 'CC BY-NC-SA 3.0' })).toBe(false);
    expect(mayStore({ provider: 'wikimedia-commons', licence: ' ' })).toBe(false);
  });
});
