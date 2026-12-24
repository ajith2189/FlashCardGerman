import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { and, eq } from 'drizzle-orm';
import { getScheduler, newMemory } from '@gvs/study';
import { card, reviewLog, syncRejection } from '../../src/db/schema.js';
import { memoryOf } from '../../src/modules/study/service.js';
import { createTestContext } from '../helpers.js';
import {
  cardRow,
  daysAgo,
  makeDeck,
  minutesAgo,
  push,
  review,
  undo,
  type Agent,
} from './helpers.js';

const ctx = createTestContext();
afterAll(() => ctx.close());

const logsOf = (userId: string) =>
  ctx.db.select().from(reviewLog).where(eq(reviewLog.userId, userId));
const rejectionsOf = (userId: string) =>
  ctx.db.select().from(syncRejection).where(eq(syncRejection.userId, userId));

describe('POST /api/sync/push', () => {
  let user: { agent: Agent; id: string };
  beforeAll(async () => {
    user = await ctx.createUser();
  });

  it('needs a session and a valid body', async () => {
    expect((await request(ctx.app).post('/api/sync/push').send({ events: [] })).status).toBe(401);
    expect((await user.agent.post('/api/sync/push').send({})).status).toBe(400);
    const tooMany = Array.from({ length: 501 }, () => review(randomUUID(), new Date()));
    expect((await user.agent.post('/api/sync/push').send({ events: tooMany })).status).toBe(400);
  });

  it('applies events in order and derives the FSRS state from the log', async () => {
    const { cardIds } = await makeDeck(user.agent, ['Haus']);
    const events = [
      review(cardIds[0]!, daysAgo(10)),
      review(cardIds[0]!, new Date(daysAgo(10).getTime() + 10 * 60_000)),
      review(cardIds[0]!, daysAgo(5), 'hard'),
    ];
    const res = await push(user.agent, events);
    expect(res).toEqual({
      applied: events.map((e) => e.clientReviewId),
      duplicates: [],
      rejected: [],
    });
    const row = await cardRow(ctx.db, cardIds[0]!);
    const scheduler = await getScheduler();
    const expected = scheduler.replay(
      events.map((e) => ({ kind: 'review', rating: e.rating, reviewedAt: new Date(e.reviewedAt) })),
      row.createdAt,
    );
    expect(memoryOf(row)).toEqual(expected);
  });

  it('is idempotent: a repeated batch changes nothing', async () => {
    const { cardIds } = await makeDeck(user.agent, ['Baum']);
    const first = review(cardIds[0]!, minutesAgo(30));
    const events = [
      first,
      undo(first.clientReviewId, minutesAgo(29)),
      review(cardIds[0]!, minutesAgo(28), 'easy'),
    ];
    await push(user.agent, events);
    const before = await cardRow(ctx.db, cardIds[0]!);
    const count = (await logsOf(user.id)).length;
    const again = await push(user.agent, events);
    expect(again.applied).toEqual([]);
    expect(again.duplicates).toEqual(events.map((e) => e.clientReviewId));
    expect(await cardRow(ctx.db, cardIds[0]!)).toEqual(before);
    expect(await logsOf(user.id)).toHaveLength(count);
  });

  it('counts an id that appears twice in one batch only once', async () => {
    const { cardIds } = await makeDeck(user.agent, ['Tür']);
    const e = review(cardIds[0]!, minutesAgo(5));
    const res = await push(user.agent, [e, e]);
    expect(res.applied).toEqual([e.clientReviewId]);
    expect(res.duplicates).toEqual([e.clientReviewId]);
    expect((await cardRow(ctx.db, cardIds[0]!)).reps).toBe(1);
  });

  it('survives concurrent uploads of the same batch without duplicate reviews', async () => {
    const { cardIds } = await makeDeck(user.agent, ['Fenster', 'Dach']);
    const events = [
      review(cardIds[0]!, minutesAgo(50)),
      review(cardIds[1]!, minutesAgo(49)),
      review(cardIds[0]!, minutesAgo(40)),
      review(cardIds[1]!, minutesAgo(39), 'again'),
    ];
    const results = await Promise.all(Array.from({ length: 5 }, () => push(user.agent, events)));
    for (const e of events) {
      const applied = results.filter((r) => r.applied.includes(e.clientReviewId));
      expect(applied, e.clientReviewId).toHaveLength(1);
      const rows = (await logsOf(user.id)).filter((l) => l.clientReviewId === e.clientReviewId);
      expect(rows).toHaveLength(1);
    }
    expect(results.flatMap((r) => r.rejected)).toEqual([]);
    expect((await cardRow(ctx.db, cardIds[0]!)).reps).toBe(2);
    expect((await cardRow(ctx.db, cardIds[1]!)).reps).toBe(2);
  });

  it('merges two devices: the result does not depend on the upload order', async () => {
    const { cardIds } = await makeDeck(user.agent, ['Uhr', 'Zeit']);
    const at = [daysAgo(9), daysAgo(8), daysAgo(4), daysAgo(1)];
    const ratings = ['good', 'again', 'good', 'easy'] as const;
    const history = (cardId: string) => at.map((t, i) => review(cardId, t, ratings[i]!));
    const a = history(cardIds[0]!);
    const b = history(cardIds[1]!);
    // card 0: chronological; card 1: device 2 uploads its newer answers before device 1 comes online
    await push(user.agent, a);
    await push(user.agent, [b[1]!, b[3]!]);
    await push(user.agent, [b[0]!, b[2]!]);
    const [x, y] = [await cardRow(ctx.db, cardIds[0]!), await cardRow(ctx.db, cardIds[1]!)];
    expect(memoryOf(y)).toEqual(memoryOf(x));
    expect(y.reps).toBe(4);
  });

  it('keeps a late review when the newer one is undone afterwards', async () => {
    const { cardIds } = await makeDeck(user.agent, ['Woche']);
    const newer = review(cardIds[0]!, daysAgo(2), 'easy');
    const older = review(cardIds[0]!, daysAgo(6), 'good');
    await push(user.agent, [newer]);
    await push(user.agent, [older]);
    await push(user.agent, [undo(newer.clientReviewId)]);
    const row = await cardRow(ctx.db, cardIds[0]!);
    const scheduler = await getScheduler();
    expect(memoryOf(row)).toEqual(
      scheduler.review(newMemory(row.createdAt), 'good', new Date(older.reviewedAt)),
    );
  });

  it('does not lose a schedule that is not in the log (imported card)', async () => {
    const { cardIds } = await makeDeck(user.agent, ['Monat']);
    const imported = {
      state: 'review' as const,
      stability: 40,
      difficulty: 5,
      reps: 12,
      lapses: 1,
      scheduledDays: 40,
      lastReview: daysAgo(40),
      due: daysAgo(0),
    };
    await ctx.db.update(card).set(imported).where(eq(card.id, cardIds[0]!));
    const base = memoryOf(await cardRow(ctx.db, cardIds[0]!));
    const newer = review(cardIds[0]!, daysAgo(1));
    await push(user.agent, [newer]);
    // an older answer from another device, and one from before the imported schedule
    await push(user.agent, [review(cardIds[0]!, daysAgo(3)), review(cardIds[0]!, daysAgo(60))]);
    const row = await cardRow(ctx.db, cardIds[0]!);
    expect(row.reps).toBe(14);
    expect(row.stability).toBeGreaterThan(base.stability);
  });

  it('accepts reviews of cards that were suspended on another device', async () => {
    const { notes, cardIds } = await makeDeck(user.agent, ['Jahr']);
    await user.agent
      .post('/api/notes/bulk')
      .send({ action: 'suspend', noteIds: [notes[0]!.id], suspended: true });
    const res = await push(user.agent, [review(cardIds[0]!, minutesAgo(3))]);
    expect(res.applied).toHaveLength(1);
    const row = await cardRow(ctx.db, cardIds[0]!);
    expect(row).toMatchObject({ suspended: true, reps: 1 });
  });

  it('records reviews of deleted cards once and still applies the rest', async () => {
    const u = await ctx.createUser();
    const { notes, cardIds } = await makeDeck(u.agent, ['weg', 'bleibt']);
    await u.agent.delete(`/api/notes/${notes[0]!.id}`);
    const lost = review(cardIds[0]!, minutesAgo(9));
    const kept = review(cardIds[1]!, minutesAgo(8));
    const batch = [lost, undo(lost.clientReviewId, minutesAgo(9)), kept];
    const res = await push(u.agent, batch);
    expect(res.applied).toEqual([kept.clientReviewId]);
    expect(res.rejected).toEqual([
      { clientReviewId: lost.clientReviewId, reason: 'card_deleted' },
      { clientReviewId: batch[1]!.clientReviewId, reason: 'review_not_found' },
    ]);
    await Promise.all([push(u.agent, batch), push(u.agent, batch)]);
    const rows = await rejectionsOf(u.id);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.clientReviewId === lost.clientReviewId)).toMatchObject({
      cardId: cardIds[0],
      reason: 'card_deleted',
      acknowledgedAt: null,
    });
  });

  it('rejects a wrong device clock and reused ids instead of blocking the queue', async () => {
    const u = await ctx.createUser();
    const { cardIds } = await makeDeck(u.agent, ['jetzt', 'gleich']);
    const good = review(cardIds[0]!, minutesAgo(4));
    const future = review(cardIds[0]!, new Date(Date.now() + 3 * 86_400_000));
    const reused = review(cardIds[1]!, minutesAgo(2), 'good', good.clientReviewId);
    const reusedByUndo = undo(good.clientReviewId, new Date(), good.clientReviewId);
    const last = review(cardIds[1]!, minutesAgo(1));
    const res = await push(u.agent, [good, future, reused, reusedByUndo, last]);
    expect(res.applied).toEqual([good.clientReviewId, last.clientReviewId]);
    expect(res.rejected.map((r) => r.reason)).toEqual([
      'clock_ahead',
      'id_conflict',
      'id_conflict',
    ]);
  });

  it('isolates users: foreign cards and reviews are rejected like unknown ones', async () => {
    const [a, b] = [await ctx.createUser(), await ctx.createUser()];
    const { cardIds } = await makeDeck(a.agent, ['geheim']);
    const own = review(cardIds[0]!, minutesAgo(20));
    await push(a.agent, [own]);
    const before = await cardRow(ctx.db, cardIds[0]!);

    const foreign = review(cardIds[0]!, minutesAgo(10));
    const unknown = review(randomUUID(), minutesAgo(10));
    const foreignUndo = undo(own.clientReviewId);
    const res = await push(b.agent, [foreign, unknown, foreignUndo]);
    expect(res.applied).toEqual([]);
    expect(res.rejected.map((r) => r.reason)).toEqual([
      'card_not_found',
      'card_not_found',
      'review_not_found',
    ]);
    // same answer after the owner deleted it: nothing about the card can be learned
    expect(await cardRow(ctx.db, cardIds[0]!)).toEqual(before);
    expect(await logsOf(b.id)).toEqual([]);
    expect(await rejectionsOf(a.id)).toEqual([]);
    const [log] = await ctx.db
      .select()
      .from(reviewLog)
      .where(and(eq(reviewLog.userId, a.id), eq(reviewLog.kind, 'undo')));
    expect(log).toBeUndefined();
    await ctx.db.update(card).set({ deletedAt: new Date() }).where(eq(card.id, cardIds[0]!));
    const after = await push(b.agent, [review(cardIds[0]!, minutesAgo(5))]);
    expect(after.rejected[0]!.reason).toBe('card_not_found');
  });

  it('lets two users use the same clientReviewId independently', async () => {
    const [a, b] = [await ctx.createUser(), await ctx.createUser()];
    const id = randomUUID();
    const ca = (await makeDeck(a.agent, ['eins'])).cardIds[0]!;
    const cb = (await makeDeck(b.agent, ['zwei'])).cardIds[0]!;
    expect((await push(a.agent, [review(ca, minutesAgo(1), 'good', id)])).applied).toEqual([id]);
    expect((await push(b.agent, [review(cb, minutesAgo(1), 'good', id)])).applied).toEqual([id]);
  });

  it('refuses a queue that belongs to another user than the session', async () => {
    const [a, b] = [await ctx.createUser(), await ctx.createUser()];
    const { cardIds } = await makeDeck(a.agent, ['fremd']);
    const send = (agent: Agent, header: string) =>
      agent
        .post('/api/sync/push')
        .set('X-Gvs-User', header)
        .send({ events: [review(cardIds[0]!, minutesAgo(1))] });
    const wrong = await send(b.agent, a.id);
    expect(wrong.status).toBe(409);
    expect(wrong.body.type).toBe('urn:gvs:sync:different-user');
    expect(await rejectionsOf(b.id)).toEqual([]); // nothing was touched, the device keeps its queue
    expect((await send(a.agent, a.id)).status).toBe(200);
    expect((await b.agent.get('/api/sync/pull').set('X-Gvs-User', a.id)).status).toBe(409);
  });
});
