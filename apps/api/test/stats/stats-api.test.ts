import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { and, eq, sql } from 'drizzle-orm';
import {
  defaultUserSettings,
  statsSummarySchema,
  type Rating,
  type UserSettings,
} from '@gvs/shared';
import { studyDayEnd, studyDayStart } from '@gvs/study';
import { card, note, reviewLog, userSettings } from '../../src/db/schema.js';
import { statsDetailsSchema } from '../../src/modules/stats/schemas.js';
import { createStatsService } from '../../src/modules/stats/service.js';
import { createStudyService } from '../../src/modules/study/service.js';
import { createTestContext } from '../helpers.js';

const ctx = createTestContext();
afterAll(() => ctx.close());

type User = Awaited<ReturnType<typeof ctx.createUser>>;
const settingsOf = (id: string) => ctx.ctx.services.settings.get(id);
const stats = createStatsService(ctx.db, settingsOf);
const study = createStudyService(ctx.db, settingsOf);

async function setSettings(userId: string, patch: Partial<UserSettings>) {
  const settings = { ...defaultUserSettings, ...patch };
  await ctx.db
    .insert(userSettings)
    .values({ userId, settings })
    .onConflictDoUpdate({ target: userSettings.userId, set: { settings } });
}

/** A deck with `count` nouns; returns one card id per note, in order. */
async function makeCards(u: User, count: number, name = 'Deck') {
  const d = (await u.agent.post('/api/decks').send({ name })).body as { id: string };
  const cards: { cardId: string; noteId: string }[] = [];
  for (let i = 0; i < count; i++) {
    const n = await u.agent.post('/api/notes').send({
      deckId: d.id,
      german: `Wort${name}${i}`,
      english: `word ${i}`,
      wordType: 'noun',
      article: 'das',
      cefrLevel: i % 2 === 0 ? 'A1' : null,
    });
    expect(n.status).toBe(201);
    cards.push({ noteId: n.body.id, cardId: n.body.cards[0].id });
  }
  return { deckId: d.id, cards };
}

const answer = async (
  u: User,
  cardId: string,
  at: string,
  rating: Rating = 'good',
  durationMs?: number,
) => {
  const clientReviewId = randomUUID();
  await study.submit(
    u.id,
    { clientReviewId, cardId, rating, reviewedAt: new Date(at).toISOString(), durationMs },
    new Date('2030-01-01T00:00:00Z'),
  );
  return clientReviewId;
};
const undo = (u: User, id: string, at: string) =>
  study.undo(u.id, {
    clientReviewId: randomUUID(),
    undoesClientReviewId: id,
    at: new Date(at).toISOString(),
  });

describe('GET /api/stats/*', () => {
  it('needs a session', async () => {
    for (const path of ['summary', 'details'])
      expect((await request(ctx.app).get(`/api/stats/${path}`)).status).toBe(401);
  });

  it('answers with empty but valid statistics for a new user', async () => {
    const u = await ctx.createUser();
    const summary = await u.agent.get('/api/stats/summary');
    expect(summary.status).toBe(200);
    const s = statsSummarySchema.parse(summary.body);
    expect(s).toMatchObject({ streakDays: 0, reviewsToday: 0, totalCards: 0, retention: null });
    const d = statsDetailsSchema.parse((await u.agent.get('/api/stats/details')).body);
    expect(d.firstReviewDay).toBeNull();
    expect(d.summary).toEqual(s);
  });

  it('reflects reviews and undo sent through the study endpoints', async () => {
    const u = await ctx.createUser();
    const { cards } = await makeCards(u, 2);
    const id = randomUUID();
    const at = new Date().toISOString();
    for (const [clientReviewId, i] of [[id, 0] as const, [randomUUID(), 1] as const]) {
      const body = {
        clientReviewId,
        cardId: cards[i]!.cardId,
        rating: 'again',
        reviewedAt: at,
        durationMs: 3000,
      };
      expect((await u.agent.post('/api/study/reviews').send(body)).status).toBe(201);
      // The same upload twice must not count twice.
      expect((await u.agent.post('/api/study/reviews').send(body)).status).toBe(200);
    }
    const before = (await u.agent.get('/api/stats/details')).body;
    expect(before.summary).toMatchObject({ reviewsToday: 2, newToday: 2, streakDays: 1 });
    expect(before.time.totalMs).toBe(6000);

    await u.agent
      .post('/api/study/reviews/undo')
      .send({ clientReviewId: randomUUID(), undoesClientReviewId: id, at });
    const after = (await u.agent.get('/api/stats/details')).body;
    expect(after.summary).toMatchObject({ reviewsToday: 1, newToday: 1, streakDays: 1 });
    expect(after.summary.byState).toEqual({ new: 1, learning: 1, young: 0, mature: 0 });
    expect(after.time.totalMs).toBe(3000);
    expect(after.days.at(-1).words).toBe(1);
  });

  it('never shows anything of another user', async () => {
    const a = await ctx.createUser();
    const b = await ctx.createUser();
    const { cards, deckId } = await makeCards(a, 3, 'Private');
    for (const c of cards) await answer(a, c.cardId, new Date().toISOString(), 'again', 1000);
    await ctx.db.update(card).set({ isLeech: true }).where(eq(card.ownerId, a.id));
    // Even a deck shared with B must not leak A's progress.
    await a.agent.post(`/api/decks/${deckId}/shares`).send({ email: b.email });

    const mine = (await a.agent.get('/api/stats/details')).body;
    expect(mine.leeches).toHaveLength(3);
    const theirs = (await b.agent.get('/api/stats/details')).body;
    expect(theirs).toMatchObject({ totalReviews: 0, hardest: [], mostForgotten: [], leeches: [] });
    expect(theirs.summary).toMatchObject({ totalCards: 0, totalNotes: 0, reviewsToday: 0 });
    expect(JSON.stringify(theirs)).not.toContain('WortPrivate');

    // An undo row of B that names A's review id has no effect on A.
    const [log] = await ctx.db.select().from(reviewLog).where(eq(reviewLog.userId, a.id)).limit(1);
    const own = await makeCards(b, 1, 'Own');
    await ctx.db.insert(reviewLog).values({
      userId: b.id,
      cardId: own.cards[0]!.cardId,
      clientReviewId: randomUUID(),
      kind: 'undo',
      undoesReviewId: log!.clientReviewId,
      reviewedAt: new Date(),
    });
    expect((await stats.details(a.id)).totalReviews).toBe(3);
  });

  it('keeps past activity when a word is deleted, but not in the current figures', async () => {
    const u = await ctx.createUser();
    const { cards } = await makeCards(u, 2);
    for (let i = 0; i < 6; i++)
      await answer(u, cards[0]!.cardId, `2026-05-0${i + 1}T10:00:00Z`, 'again');
    const now = new Date('2026-05-06T12:00:00Z');
    expect((await stats.details(u.id, now)).hardest).toHaveLength(1);
    await u.agent.delete(`/api/notes/${cards[0]!.noteId}`);
    const d = await stats.details(u.id, now);
    expect(d.totalReviews).toBe(6);
    expect(d.summary.totalCards).toBe(1);
    expect(d.hardest).toEqual([]);
  });

  it('counts a late (offline) answer on the day it was given', async () => {
    const u = await ctx.createUser();
    const { cards } = await makeCards(u, 1);
    const c = cards[0]!.cardId;
    await answer(u, c, '2026-05-10T10:00:00Z', 'good');
    await answer(u, c, '2026-05-08T10:00:00Z', 'easy'); // uploaded afterwards
    const d = await stats.details(u.id, new Date('2026-05-10T12:00:00Z'));
    const day = (k: string) => d.days.find((x) => x.date === k)!;
    expect(day('2026-05-08')).toMatchObject({ reviews: 1, newCards: 1, retentionReviews: 0 });
    // By the 10th the card had already been learned, although the server saw this answer first.
    expect(day('2026-05-10')).toMatchObject({ reviews: 1, newCards: 0, retentionReviews: 1 });
  });

  it('moves day borders with the time zone and the day-start hour', async () => {
    const u = await ctx.createUser();
    const { cards } = await makeCards(u, 1);
    // 01:30 UTC on 29 March 2026: 03:30 in Berlin (just after the DST jump), 20:30 on the 28th in Chicago.
    await answer(u, cards[0]!.cardId, '2026-03-29T01:30:00Z');
    const now = new Date('2026-03-29T12:00:00Z');
    const reviewedOn = async () =>
      (await stats.details(u.id, now)).days.filter((x) => x.reviews > 0).map((x) => x.date);
    await setSettings(u.id, { timeZone: 'Europe/Berlin', dayStartHour: 4 });
    expect(await reviewedOn()).toEqual(['2026-03-28']);
    await setSettings(u.id, { timeZone: 'Europe/Berlin', dayStartHour: 3 });
    expect(await reviewedOn()).toEqual(['2026-03-29']);
    await setSettings(u.id, { timeZone: 'America/Chicago', dayStartHour: 0 });
    expect(await reviewedOn()).toEqual(['2026-03-28']);
    await setSettings(u.id, { timeZone: 'Asia/Tokyo', dayStartHour: 4 });
    expect(await reviewedOn()).toEqual(['2026-03-29']);
  });

  it('keeps a streak across both clock changes', async () => {
    const u = await ctx.createUser();
    const { cards } = await makeCards(u, 1);
    for (const [from, now] of [
      ['2026-03-26', '2026-03-31T20:00:00Z'],
      ['2026-10-22', '2026-10-27T20:00:00Z'],
    ] as const) {
      for (let i = 0; i < 6; i++) {
        const at = new Date(`${from}T21:30:00Z`).getTime() + i * 86_400_000;
        if (at < new Date(now).getTime())
          await answer(u, cards[0]!.cardId, new Date(at).toISOString());
      }
      expect((await stats.details(u.id, new Date(now))).summary.streakDays).toBe(5);
    }
  });
});

/**
 * Reproducibility: a pseudo-random history (with undone and late answers) goes through the real study service. The
 * figures are then recomputed from the raw review_log in two independent ways: SQL wall-clock arithmetic for the
 * days, and a plain walk through the day windows of @gvs/study.
 */
describe('figures are reproducible from review_log', () => {
  const NOW = new Date('2026-04-05T19:00:00Z');
  const TZ = 'Europe/Berlin';

  it('matches an independent recomputation', { timeout: 60_000 }, async () => {
    const u = await ctx.createUser();
    const { cards } = await makeCards(u, 6);
    let seed = 42;
    const rnd = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    const ratings: Rating[] = ['again', 'hard', 'good', 'good', 'easy'];
    let t = new Date('2026-03-01T05:00:00Z').getTime();
    while (t < NOW.getTime() - 3 * 3600_000) {
      const c = cards[Math.floor(rnd() * cards.length)]!.cardId;
      const late = rnd() < 0.1 ? 40 * 3600_000 : 0;
      const at = new Date(t - late).toISOString();
      const id = await answer(
        u,
        c,
        at,
        ratings[Math.floor(rnd() * ratings.length)],
        rnd() < 0.8 ? Math.floor(rnd() * 90_000) : undefined,
      );
      if (rnd() < 0.12) await undo(u, id, at);
      t += (0.5 + rnd() * 9) * 3600_000;
    }
    const d = statsDetailsSchema.parse(await stats.details(u.id, NOW));

    // 1. SQL: the study day is the local wall-clock time minus four hours.
    const { rows } = await ctx.db.execute<{
      day: string;
      reviews: number;
      correct: number;
      ms: number;
    }>(sql`
      select to_char((r.reviewed_at at time zone ${TZ}) - interval '4 hours', 'YYYY-MM-DD') as day,
             count(*)::int as reviews,
             (count(*) filter (where r.rating <> 'again'))::int as correct,
             coalesce(sum(least(r.duration_ms, 60000)) filter (where r.duration_ms is not null), 0)::int as ms
      from review_log r
      where r.user_id = ${u.id} and r.kind = 'review'
        and not exists (
          select 1 from review_log x
          where x.user_id = r.user_id and x.kind = 'undo' and x.undoes_review_id = r.client_review_id
        )
      group by 1 order by 1`);
    expect(rows.length).toBeGreaterThan(25);
    expect(
      d.days
        .filter((x) => x.reviews > 0)
        .map((x) => ({ day: x.date, reviews: x.reviews, correct: x.correct, ms: x.studyMs })),
    ).toEqual(rows);
    expect(d.totalReviews).toBe(rows.reduce((n, r) => n + r.reviews, 0));
    expect(d.time.totalMs).toBe(rows.reduce((n, r) => n + r.ms, 0));

    // 2. Raw rows and the day windows: today, streak, words started and rankings.
    const log = await ctx.db.select().from(reviewLog).where(eq(reviewLog.userId, u.id));
    const undone = new Set(log.filter((l) => l.kind === 'undo').map((l) => l.undoesReviewId));
    expect(undone.size).toBeGreaterThan(3);
    const counted = log
      .filter((l) => l.kind === 'review' && !undone.has(l.clientReviewId))
      .sort((a, b) => a.reviewedAt.getTime() - b.reviewedAt.getTime());
    let end = studyDayEnd(NOW, TZ, 4);
    let start = studyDayStart(NOW, TZ, 4);
    const inWindow = () => counted.filter((l) => l.reviewedAt >= start && l.reviewedAt < end);
    expect(d.summary.reviewsToday).toBe(inWindow().length);
    let streak = 0;
    if (inWindow().length === 0) {
      end = start;
      start = studyDayStart(new Date(end.getTime() - 1), TZ, 4);
    }
    while (inWindow().length > 0) {
      streak += 1;
      end = start;
      start = studyDayStart(new Date(end.getTime() - 1), TZ, 4);
    }
    expect(d.summary.streakDays).toBe(streak);
    expect(d.days.at(-1)!.words).toBe(new Set(counted.map((l) => l.cardId)).size);

    const again = new Map<string, [number, number]>();
    for (const l of counted) {
      const v = again.get(l.cardId) ?? [0, 0];
      again.set(l.cardId, [v[0] + (l.rating === 'again' ? 1 : 0), v[1] + 1]);
    }
    for (const w of d.hardest) {
      const c = cards.find((x) => x.noteId === w.noteId)!.cardId;
      expect([w.again, w.reviews]).toEqual(again.get(c));
    }

    // Same log, same answer.
    expect(await stats.details(u.id, NOW)).toEqual(d);
  });

  it('derives lapses and retention that agree with the replayed card state', async () => {
    const u = await ctx.createUser();
    const { cards } = await makeCards(u, 1);
    const c = cards[0]!.cardId;
    let day = new Date('2026-01-01T10:00:00Z').getTime();
    for (const r of ['easy', 'good', 'again', 'good', 'good', 'again', 'easy'] as Rating[]) {
      await answer(u, c, new Date(day).toISOString(), r);
      day += 4 * 86_400_000;
    }
    const [row] = await ctx.db
      .select()
      .from(card)
      .where(and(eq(card.id, c), eq(card.ownerId, u.id)));
    const d = await stats.details(u.id, new Date('2026-01-26T10:00:00Z'));
    expect(row!.lapses).toBe(2);
    expect(d.mostForgotten[0]).toMatchObject({ lapses: 2, reviews: 7, again: 2 });
    const reviewed = d.days.reduce((n, x) => n + x.retentionReviews, 0);
    const passed = d.days.reduce((n, x) => n + x.retentionPassed, 0);
    expect(reviewed - passed).toBe(row!.lapses);
  });
});

describe('levels and forecast', () => {
  it('reports unknown levels as unknown and flags estimated ones', async () => {
    const u = await ctx.createUser();
    const { cards } = await makeCards(u, 3);
    await ctx.db.update(note).set({ cefrEstimated: true }).where(eq(note.id, cards[0]!.noteId));
    await ctx.db
      .update(card)
      .set({ state: 'review', scheduledDays: 30, due: new Date(Date.now() + 5 * 86_400_000) })
      .where(eq(card.id, cards[0]!.cardId));
    const d = (await u.agent.get('/api/stats/details')).body;
    expect(d.summary.byLevel).toEqual({ A1: 2, unknown: 1 });
    expect(d.notesWithEstimatedLevel).toBe(1);
    expect(d.cards).toMatchObject({ new: 2, mature: 1 });
    expect(d.summary.forecast).toHaveLength(30);
    expect(d.summary.forecast[5].due).toBe(1);
    expect(d.dueToday).toBe(0);
  });
});
