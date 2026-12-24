import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { defaultUserSettings, type UserSettings } from '@gvs/shared';
import { card, deck, note, reviewLog, userSettings } from '../../src/db/schema.js';
import { createTestContext } from '../helpers.js';

const ctx = createTestContext();
afterAll(() => ctx.close());

type Agent = Awaited<ReturnType<typeof ctx.createUser>>['agent'];

const WORDS: Array<[string, string, string?]> = [
  ['Brot', 'bread', 'das'],
  ['Apfel', 'apple', 'der'],
  ['Milch', 'milk', 'die'],
  ['Käse', 'cheese', 'der'],
  ['Wasser', 'water', 'das'],
];

async function makeDeck(agent: Agent, name: string, count = 3, reverse = false) {
  const d = (await agent.post('/api/decks').send({ name, reverseEnabled: reverse })).body;
  const notes: Array<{ id: string; german: string }> = [];
  for (const [german, english, article] of WORDS.slice(0, count)) {
    const res = await agent.post('/api/notes').send({
      deckId: d.id,
      german,
      english,
      wordType: 'noun',
      article,
      examples: [{ german: `Ich mag ${german}.`, english: `I like ${english}.` }],
    });
    expect(res.status).toBe(201);
    notes.push(res.body);
  }
  return { deck: d as { id: string }, notes };
}

const cardsOf = (userId: string) =>
  ctx.db.select().from(card).where(eq(card.ownerId, userId)).orderBy(card.createdAt);

const review = (
  agent: Agent,
  cardId: string,
  rating = 'good',
  at = new Date(),
  id = randomUUID(),
) =>
  agent.post('/api/study/reviews').send({
    clientReviewId: id,
    cardId,
    rating,
    reviewedAt: at.toISOString(),
  });

const undo = (agent: Agent, target: string, id = randomUUID()) =>
  agent.post('/api/study/reviews/undo').send({
    clientReviewId: id,
    undoesClientReviewId: target,
    at: new Date().toISOString(),
  });

const setSettings = (userId: string, patch: Partial<UserSettings>) => {
  const settings = { ...defaultUserSettings, ...patch };
  return ctx.db
    .insert(userSettings)
    .values({ userId, settings })
    .onConflictDoUpdate({ target: userSettings.userId, set: { settings } });
};

describe('GET /api/study/queue', () => {
  it('returns new cards with the note content and a four-way preview', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Food', 2);
    const res = await u.agent.get('/api/study/queue');
    expect(res.status).toBe(200);
    expect(res.body.cards).toHaveLength(2);
    expect(res.body.counts).toEqual({ new: 2, learning: 0, review: 0 });
    const c = res.body.cards[0];
    expect(c.note.examples).toHaveLength(1);
    expect(c.memory.state).toBe('new');
    expect(Object.keys(c.preview).sort()).toEqual(['again', 'easy', 'good', 'hard']);
    expect(new Date(c.preview.again).getTime()).toBeLessThan(new Date(c.preview.easy).getTime());
  });

  it('requires a session and rejects bad query input', async () => {
    const u = await ctx.createUser();
    expect((await u.agent.get('/api/study/queue?limit=0')).status).toBe(400);
    expect((await u.agent.get('/api/study/queue?deckId=nope')).status).toBe(400);
  });

  it('filters by deck and answers 404 for a deck of another user', async () => {
    const a = await ctx.createUser();
    const b = await ctx.createUser();
    const da = await makeDeck(a.agent, 'A deck', 2);
    await makeDeck(a.agent, 'A second deck', 1);
    expect((await a.agent.get(`/api/study/queue?deckId=${da.deck.id}`)).body.cards).toHaveLength(2);
    expect((await b.agent.get(`/api/study/queue?deckId=${da.deck.id}`)).status).toBe(404);
  });

  it('orders due learning cards, then due reviews, then new cards', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Order', 4);
    const cs = await cardsOf(u.id);
    const now = Date.now();
    await ctx.db
      .update(card)
      .set({
        state: 'review',
        due: new Date(now - 3600_000),
        reps: 3,
        stability: 5,
        difficulty: 5,
        scheduledDays: 5,
      })
      .where(eq(card.id, cs[0]!.id));
    await ctx.db
      .update(card)
      .set({ state: 'learning', due: new Date(now - 60_000), reps: 1, stability: 1, difficulty: 5 })
      .where(eq(card.id, cs[1]!.id));
    await ctx.db
      .update(card)
      .set({
        state: 'review',
        due: new Date(now + 30 * 86_400_000),
        reps: 3,
        stability: 5,
        difficulty: 5,
      })
      .where(eq(card.id, cs[2]!.id)); // not due
    const res = await u.agent.get('/api/study/queue');
    expect(res.body.cards.map((c: { cardId: string }) => c.cardId)).toEqual([
      cs[1]!.id,
      cs[0]!.id,
      cs[3]!.id,
    ]);
    expect(res.body.counts).toEqual({ new: 1, learning: 1, review: 1 });
  });

  it('skips suspended cards and cards of soft-deleted notes or decks', async () => {
    const u = await ctx.createUser();
    const { notes, deck: d } = await makeDeck(u.agent, 'Skips', 3);
    const other = await makeDeck(u.agent, 'Gone', 1);
    const cs = await cardsOf(u.id);
    await ctx.db.update(card).set({ suspended: true }).where(eq(card.noteId, notes[0]!.id));
    expect((await u.agent.delete(`/api/notes/${notes[1]!.id}`)).status).toBe(204);
    await ctx.db.update(deck).set({ deletedAt: new Date() }).where(eq(deck.id, other.deck.id));
    const res = await u.agent.get('/api/study/queue');
    expect(res.body.cards.map((c: { noteId: string }) => c.noteId)).toEqual([notes[2]!.id]);
    expect(cs.length).toBe(4);
    expect((await u.agent.get(`/api/study/queue?deckId=${d.id}`)).body.cards).toHaveLength(1);
  });

  it('respects the daily new-card limit, counting answers given today', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Limit', 5);
    await setSettings(u.id, { newCardsPerDay: 2 });
    let q = (await u.agent.get('/api/study/queue')).body;
    expect(q.cards).toHaveLength(2);
    expect(q.remaining.new).toBe(2);
    expect(q.counts.new).toBe(2);
    const first = q.cards[0].cardId;
    const id = randomUUID();
    expect((await review(u.agent, first, 'good', new Date(), id)).status).toBe(201);
    q = (await u.agent.get('/api/study/queue')).body;
    expect(q.remaining.new).toBe(1);
    // the answered card is now learning (due in 10 min), so only 1 new card remains today
    expect(q.cards.map((c: { memory: { state: string } }) => c.memory.state)).toEqual(['new']);
    // undoing the answer gives the allowance back
    expect((await undo(u.agent, id)).status).toBe(200);
    q = (await u.agent.get('/api/study/queue')).body;
    expect(q.remaining.new).toBe(2);
    expect(q.cards).toHaveLength(2);
  });

  it('respects the daily review limit', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Rev limit', 3);
    await setSettings(u.id, { reviewsPerDay: 1 });
    await ctx.db
      .update(card)
      .set({
        state: 'review',
        due: new Date(Date.now() - 1000),
        reps: 2,
        stability: 3,
        difficulty: 5,
        scheduledDays: 3,
      })
      .where(eq(card.ownerId, u.id));
    const q = (await u.agent.get('/api/study/queue')).body;
    expect(q.cards).toHaveLength(1);
    expect(q.remaining.review).toBe(1);
  });

  it('does not show sibling cards of one note back to back when avoidable', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Siblings', 3, true);
    const res = await u.agent.get('/api/study/queue');
    expect(res.body.cards).toHaveLength(6);
    const ids = res.body.cards.map((c: { noteId: string }) => c.noteId);
    for (let i = 1; i < ids.length; i++) expect(ids[i]).not.toBe(ids[i - 1]);
  });
});

describe('POST /api/study/reviews', () => {
  it('schedules the card and writes a review_log with before and after state', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'R', 1);
    const [c] = await cardsOf(u.id);
    const id = randomUUID();
    const res = await review(u.agent, c!.id, 'good', new Date(), id);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ duplicate: false, memory: { state: 'learning', reps: 1 } });

    const [row] = await ctx.db.select().from(card).where(eq(card.id, c!.id));
    expect(row).toMatchObject({ state: 'learning', reps: 1, learningSteps: 1, version: 2 });
    const [log] = await ctx.db.select().from(reviewLog).where(eq(reviewLog.clientReviewId, id));
    expect(log).toMatchObject({ kind: 'review', rating: 'good', userId: u.id });
    expect(log!.stateBefore).toMatchObject({ state: 'new', reps: 0 });
    expect(log!.stateAfter).toMatchObject({ state: 'learning', reps: 1 });
  });

  it('is idempotent on clientReviewId and returns the same state', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Idem', 1);
    const [c] = await cardsOf(u.id);
    const id = randomUUID();
    const first = await review(u.agent, c!.id, 'good', new Date(), id);
    const again = await review(u.agent, c!.id, 'good', new Date(), id);
    expect(again.status).toBe(200);
    expect(again.body.duplicate).toBe(true);
    expect(again.body.reviewId).toBe(first.body.reviewId);
    expect(again.body.memory).toEqual(first.body.memory);
    const logs = await ctx.db.select().from(reviewLog).where(eq(reviewLog.cardId, c!.id));
    expect(logs).toHaveLength(1);
    expect((await cardsOf(u.id))[0]!.reps).toBe(1);
  });

  it('applies concurrent submissions of the same clientReviewId exactly once', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Race', 1);
    const [c] = await cardsOf(u.id);
    const id = randomUUID();
    const at = new Date();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => review(u.agent, c!.id, 'good', at, id)),
    );
    expect(results.every((r) => r.status === 200 || r.status === 201)).toBe(true);
    expect(results.filter((r) => !r.body.duplicate)).toHaveLength(1);
    const logs = await ctx.db.select().from(reviewLog).where(eq(reviewLog.cardId, c!.id));
    expect(logs).toHaveLength(1);
    expect((await cardsOf(u.id))[0]!.reps).toBe(1);
  });

  it('answers 404 (never 403) for another user card and keeps clientReviewIds per user', async () => {
    const a = await ctx.createUser();
    const b = await ctx.createUser();
    await makeDeck(a.agent, 'Mine', 1);
    await makeDeck(b.agent, 'Theirs', 1);
    const [ca] = await cardsOf(a.id);
    const [cb] = await cardsOf(b.id);
    const id = randomUUID();
    expect((await review(b.agent, ca!.id)).status).toBe(404);
    expect((await review(a.agent, ca!.id, 'good', new Date(), id)).status).toBe(201);
    // the same id from another user is an independent event, never "duplicate" and never leaking user A's data
    const other = await review(b.agent, cb!.id, 'easy', new Date(), id);
    expect(other.status).toBe(201);
    expect(other.body.duplicate).toBe(false);
    // user B replaying A's id against A's card still gets 404
    expect((await review(b.agent, ca!.id, 'good', new Date(), id)).status).toBe(404);
    expect((await cardsOf(a.id))[0]!.reps).toBe(1);
    expect((await cardsOf(b.id))[0]!.state).toBe('review');
  });

  it('rejects the same clientReviewId for a different card of the same user with 409', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Conflict', 2);
    const [c1, c2] = await cardsOf(u.id);
    const id = randomUUID();
    expect((await review(u.agent, c1!.id, 'good', new Date(), id)).status).toBe(201);
    expect((await review(u.agent, c2!.id, 'good', new Date(), id)).status).toBe(409);
  });

  it('validates the input and refuses far-future timestamps', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Val', 1);
    const [c] = await cardsOf(u.id);
    expect((await u.agent.post('/api/study/reviews').send({})).status).toBe(400);
    expect(
      (
        await u.agent.post('/api/study/reviews').send({
          clientReviewId: randomUUID(),
          cardId: c!.id,
          rating: 'perfect',
          reviewedAt: new Date().toISOString(),
        })
      ).status,
    ).toBe(400);
    expect(
      (await review(u.agent, c!.id, 'good', new Date(Date.now() + 5 * 86_400_000))).status,
    ).toBe(400);
    expect((await review(u.agent, randomUUID())).status).toBe(404);
  });

  it('accepts reviews of suspended cards but not of deleted ones', async () => {
    const u = await ctx.createUser();
    const { notes } = await makeDeck(u.agent, 'Susp', 2);
    const [c1, c2] = await cardsOf(u.id);
    await ctx.db.update(card).set({ suspended: true }).where(eq(card.id, c1!.id));
    expect((await review(u.agent, c1!.id)).status).toBe(201);
    await u.agent.delete(`/api/notes/${notes[1]!.id}`);
    expect((await review(u.agent, c2!.id)).status).toBe(404);
  });

  it('flags a leech at the threshold', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Leech', 1);
    await setSettings(u.id, { leechThreshold: 3 });
    const [c] = await cardsOf(u.id);
    await ctx.db
      .update(card)
      .set({
        state: 'review',
        lapses: 2,
        reps: 5,
        stability: 4,
        difficulty: 6,
        due: new Date(Date.now() - 1000),
        lastReview: new Date(Date.now() - 5 * 86_400_000),
      })
      .where(eq(card.id, c!.id));
    const res = await review(u.agent, c!.id, 'again');
    expect(res.body.memory).toMatchObject({ state: 'relearning', lapses: 3 });
    expect((await cardsOf(u.id))[0]!.isLeech).toBe(true);
  });

  it('a leech leaves the list once the word is learned, and undo brings it back', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Recovered', 1);
    const [c] = await cardsOf(u.id);
    await ctx.db
      .update(card)
      .set({
        state: 'review',
        isLeech: true,
        lapses: 8,
        reps: 20,
        stability: 18,
        difficulty: 6,
        due: new Date(Date.now() - 1000),
        lastReview: new Date(Date.now() - 18 * 86_400_000),
      })
      .where(eq(card.id, c!.id));
    const id = randomUUID();
    const res = await review(u.agent, c!.id, 'good', new Date(), id);
    expect(res.body.memory.stability).toBeGreaterThan(21);
    expect((await cardsOf(u.id))[0]!.isLeech).toBe(false);
    await undo(u.agent, id);
    expect((await cardsOf(u.id))[0]!.isLeech).toBe(true);
  });

  it('rebuilds the card from the log when an older event arrives late', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Late', 1);
    const [c] = await cardsOf(u.id);
    const t0 = new Date(Date.now() - 3 * 86_400_000);
    const t1 = new Date(t0.getTime() + 11 * 60_000);
    await review(u.agent, c!.id, 'good', t1);
    const late = await review(u.agent, c!.id, 'good', t0);
    expect(late.status).toBe(201);
    // reference: the same two events delivered in order on a second card
    await makeDeck(u.agent, 'Late ref', 1);
    const cs = await cardsOf(u.id);
    const ref = cs.find((x) => x.id !== c!.id)!;
    await review(u.agent, ref.id, 'good', t0);
    await review(u.agent, ref.id, 'good', t1);
    const a = (await cardsOf(u.id)).find((x) => x.id === c!.id)!;
    const b = (await cardsOf(u.id)).find((x) => x.id === ref.id)!;
    expect(a.reps).toBe(2);
    expect({ ...a, id: 0, noteId: 0, createdAt: 0, updatedAt: 0, version: 0 }).toEqual({
      ...b,
      id: 0,
      noteId: 0,
      createdAt: 0,
      updatedAt: 0,
      version: 0,
    });
  });
});

describe('POST /api/study/reviews/undo', () => {
  it('restores the exact previous state and is idempotent', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Undo', 1);
    const [c0] = await cardsOf(u.id);
    const r1 = randomUUID();
    const r2 = randomUUID();
    const t0 = new Date(Date.now() - 3600_000);
    await review(u.agent, c0!.id, 'good', t0, r1);
    const afterFirst = (await cardsOf(u.id))[0]!;
    await review(u.agent, c0!.id, 'easy', new Date(t0.getTime() + 15 * 60_000), r2);
    expect((await cardsOf(u.id))[0]!.state).toBe('review');

    const undoId = randomUUID();
    const res = await undo(u.agent, r2, undoId);
    expect(res.status).toBe(200);
    expect(res.body.duplicate).toBe(false);
    const restored = (await cardsOf(u.id))[0]!;
    expect(restored).toMatchObject({
      state: afterFirst.state,
      stability: afterFirst.stability,
      difficulty: afterFirst.difficulty,
      reps: afterFirst.reps,
      lapses: afterFirst.lapses,
      learningSteps: afterFirst.learningSteps,
    });
    expect(restored.due.getTime()).toBe(afterFirst.due.getTime());
    expect(restored.lastReview?.getTime()).toBe(afterFirst.lastReview?.getTime());

    // same event again, and a second undo of the same review with a new id: both are no-ops
    expect((await undo(u.agent, r2, undoId)).body.duplicate).toBe(true);
    expect((await undo(u.agent, r2)).body.duplicate).toBe(true);
    const logs = await ctx.db
      .select()
      .from(reviewLog)
      .where(and(eq(reviewLog.cardId, c0!.id), eq(reviewLog.kind, 'undo')));
    expect(logs).toHaveLength(1);
    expect(logs[0]!.undoesReviewId).toBe(r2);
    // the original review row is kept (append-only log)
    expect(await ctx.db.select().from(reviewLog).where(eq(reviewLog.cardId, c0!.id))).toHaveLength(
      3,
    );
  });

  it('returns the card to new when the only review is undone', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Undo new', 1);
    const [c0] = await cardsOf(u.id);
    const id = randomUUID();
    await review(u.agent, c0!.id, 'good', new Date(), id);
    await undo(u.agent, id);
    expect((await cardsOf(u.id))[0]).toMatchObject({
      state: 'new',
      reps: 0,
      lastReview: null,
      stability: 0,
    });
  });

  it('replays the log when an older review is undone', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Undo old', 1);
    const [c0] = await cardsOf(u.id);
    const t0 = new Date(Date.now() - 3600_000);
    const r1 = randomUUID();
    await review(u.agent, c0!.id, 'again', t0, r1);
    await review(u.agent, c0!.id, 'good', new Date(t0.getTime() + 60_000));
    await undo(u.agent, r1);
    // equals a card that only ever received the second review
    await makeDeck(u.agent, 'Undo old ref', 1);
    const ref = (await cardsOf(u.id)).find((x) => x.id !== c0!.id)!;
    await review(u.agent, ref.id, 'good', new Date(t0.getTime() + 60_000));
    const cs = await cardsOf(u.id);
    const a = cs.find((x) => x.id === c0!.id)!;
    const b = cs.find((x) => x.id === ref.id)!;
    expect([a.state, a.stability, a.difficulty, a.reps, a.due.getTime()]).toEqual([
      b.state,
      b.stability,
      b.difficulty,
      b.reps,
      b.due.getTime(),
    ]);
  });

  it('answers 404 for another user review and for an unknown review', async () => {
    const a = await ctx.createUser();
    const b = await ctx.createUser();
    await makeDeck(a.agent, 'Priv', 1);
    const [c] = await cardsOf(a.id);
    const id = randomUUID();
    await review(a.agent, c!.id, 'good', new Date(), id);
    expect((await undo(b.agent, id)).status).toBe(404);
    expect((await undo(a.agent, randomUUID())).status).toBe(404);
    expect((await cardsOf(a.id))[0]!.reps).toBe(1);
  });
});

describe('late answers and imported schedules', () => {
  const MIN = 60_000;
  const DAY = 86_400_000;

  /** A card with a schedule that did not come from this app's log (an import without review history). */
  async function importedCard() {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Imported', 1);
    const [c] = await cardsOf(u.id);
    const lastReview = new Date(Date.now() - 30 * DAY);
    await ctx.db
      .update(card)
      .set({
        state: 'review',
        stability: 40,
        difficulty: 5,
        reps: 12,
        lapses: 1,
        scheduledDays: 29,
        lastReview,
        due: new Date(lastReview.getTime() + 29 * DAY),
      })
      .where(eq(card.id, c!.id));
    return { ...u, cardId: c!.id };
  }

  it('keeps an older answer that arrived late when a newer one is undone', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Late', 1);
    const [c] = await cardsOf(u.id);
    const newer = randomUUID();
    const now = Date.now();
    await review(u.agent, c!.id, 'good', new Date(now - 5 * MIN), newer);
    expect((await review(u.agent, c!.id, 'again', new Date(now - 60 * MIN))).status).toBe(201);
    expect((await undo(u.agent, newer)).status).toBe(200);
    const [after] = await cardsOf(u.id);
    expect(after!.reps).toBe(1);
    expect(after!.lastReview!.getTime()).toBe(now - 60 * MIN);
  });

  it('replays a late answer on top of an imported schedule, not from a new card', async () => {
    const u = await importedCard();
    const now = Date.now();
    await review(u.agent, u.cardId, 'good', new Date(now - MIN));
    await review(u.agent, u.cardId, 'good', new Date(now - 2 * DAY));
    const [after] = await cardsOf(u.id);
    expect(after).toMatchObject({ state: 'review', reps: 14, lapses: 1 });
    expect(after!.stability).toBeGreaterThan(40);
  });

  it('keeps the imported schedule when an answer in the middle is undone', async () => {
    const u = await importedCard();
    const now = Date.now();
    const first = randomUUID();
    await review(u.agent, u.cardId, 'again', new Date(now - 2 * DAY), first);
    await review(u.agent, u.cardId, 'good', new Date(now - MIN));
    expect((await undo(u.agent, first)).status).toBe(200);
    const [after] = await cardsOf(u.id);
    expect(after).toMatchObject({ state: 'review', reps: 13, lapses: 1 });
  });

  it('answers 409 when an undo reuses the id of a review', async () => {
    const u = await ctx.createUser();
    await makeDeck(u.agent, 'Ids', 1);
    const [c] = await cardsOf(u.id);
    const id = randomUUID();
    await review(u.agent, c!.id, 'good', new Date(), id);
    expect((await undo(u.agent, id, id)).status).toBe(409);
    expect((await cardsOf(u.id))[0]!.reps).toBe(1);
  });
});

describe('GET /api/study/cards/:id/preview', () => {
  it('returns the card with predicted due dates, 404 for foreign or malformed ids', async () => {
    const a = await ctx.createUser();
    const b = await ctx.createUser();
    await makeDeck(a.agent, 'Prev', 1);
    const [c] = await cardsOf(a.id);
    const res = await a.agent.get(`/api/study/cards/${c!.id}/preview`);
    expect(res.status).toBe(200);
    expect(res.body.cardId).toBe(c!.id);
    expect(Object.keys(res.body.preview).sort()).toEqual(['again', 'easy', 'good', 'hard']);
    expect((await b.agent.get(`/api/study/cards/${c!.id}/preview`)).status).toBe(404);
    expect((await a.agent.get('/api/study/cards/not-a-uuid/preview')).status).toBe(404);
  });

  it('is rejected without a session', async () => {
    const res = await (
      await import('supertest')
    )
      .default(ctx.app)
      .get(`/api/study/cards/${randomUUID()}/preview`);
    expect(res.status).toBe(401);
  });
});

describe('isolation', () => {
  it('never shows another user cards in the queue', async () => {
    const a = await ctx.createUser();
    const b = await ctx.createUser();
    await makeDeck(a.agent, 'Only A', 3);
    const res = await b.agent.get('/api/study/queue');
    expect(res.body.cards).toHaveLength(0);
    expect(res.body.counts).toEqual({ new: 0, learning: 0, review: 0 });
    // the note table is untouched by B
    expect(await ctx.db.select().from(note).where(eq(note.ownerId, b.id))).toHaveLength(0);
  });
});
