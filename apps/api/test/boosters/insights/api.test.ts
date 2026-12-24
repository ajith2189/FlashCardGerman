import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { and, eq, sql } from 'drizzle-orm';
import {
  statsPageSchema,
  weeklyReportSchema,
  type Rating,
  type UserSettings,
  type WeeklyReport,
} from '@gvs/shared';
import { boosterResult, card, note, reviewLog } from '../../../src/db/schema.js';
import { createReportService } from '../../../src/modules/boosters/insights/service.js';
import { createStatsService } from '../../../src/modules/stats/service.js';
import { createStudyService } from '../../../src/modules/study/service.js';
import { createTestContext } from '../../helpers.js';

const ctx = createTestContext();
afterAll(() => ctx.close());

type User = Awaited<ReturnType<typeof ctx.createUser>>;
const settingsOf = (id: string) => ctx.ctx.services.settings.get(id);
const reports = createReportService(ctx.db, settingsOf);
const stats = createStatsService(ctx.db, settingsOf);
const study = createStudyService(ctx.db, settingsOf);
const DAY = 86_400_000;
const PATH = '/api/boosters/weekly-report';

async function set(u: User, patch: Partial<UserSettings>) {
  expect((await u.agent.patch('/api/me/settings').send(patch)).status).toBe(200);
}
async function makeNotes(u: User, count: number, over: object = {}) {
  const deck = (await u.agent.post('/api/decks').send({ name: `Deck ${randomUUID()}` })).body;
  const out: { noteId: string; cardId: string }[] = [];
  for (let i = 0; i < count; i++) {
    const res = await u.agent.post('/api/notes').send({
      deckId: deck.id,
      german: `Geheimwort${i}`,
      english: `secret ${i}`,
      wordType: 'noun',
      article: 'das',
      ...over,
    });
    expect(res.status).toBe(201);
    out.push({ noteId: res.body.id, cardId: res.body.cards[0].id });
  }
  return out;
}
async function answer(u: User, cardId: string, at: string | Date, rating: Rating = 'good') {
  const clientReviewId = randomUUID();
  await study.submit(
    u.id,
    { clientReviewId, cardId, rating, reviewedAt: new Date(at).toISOString() },
    new Date('2030-01-01T00:00:00Z'),
  );
  return clientReviewId;
}
const undo = (u: User, id: string, at: string) =>
  study.undo(u.id, {
    clientReviewId: randomUUID(),
    undoesClientReviewId: id,
    at: new Date(at).toISOString(),
  });
const quiz = (
  u: User,
  noteId: string,
  at: string | Date,
  correct: boolean,
  kind = 'article-quiz',
) =>
  ctx.db
    .insert(boosterResult)
    .values({ userId: u.id, kind, noteId, correct, answeredAt: new Date(at) });

/** Wednesday 24 June 2026, noon in Berlin: week 26 is running, week 25 (15 to 21 June) is the last complete one. */
const NOW = new Date('2026-06-24T10:00:00Z');

describe('GET /api/boosters/weekly-report', () => {
  it('needs a session', async () => {
    expect((await request(ctx.app).get(PATH)).status).toBe(401);
  });

  it('answers a new user with an empty, valid report and one suggestion', async () => {
    const u = await ctx.createUser();
    const res = await u.agent.get(PATH);
    expect(res.status).toBe(200);
    const r = weeklyReportSchema.parse(res.body);
    expect(r).toMatchObject({
      running: false,
      previousWeek: null,
      before: null,
      suggestion: 'first-words',
      figures: { reviews: 0, activeDays: 0, wordsLearned: 0, retention: { ratio: null } },
    });
  });

  it('takes the running week and older ones, and refuses weeks that make no sense', async () => {
    const u = await ctx.createUser();
    const last = (await u.agent.get(PATH)).body as WeeklyReport;
    expect((await u.agent.get(`${PATH}?week=`)).body.week).toBe(last.week);
    const running = await u.agent.get(`${PATH}?week=${last.nextWeek}`);
    expect(running.body).toMatchObject({ week: last.nextWeek, running: true, nextWeek: null });
    expect((await u.agent.get(`${PATH}?week=2015-W53`)).body.start).toBe('2015-12-28');
    for (const week of [
      '2098-W01',
      '2025-W53', // that year has 52
      '2026-W00',
      '2026-W54',
      '2026-W1',
      '2026-06-15',
      '1999-W01',
      'last',
      "2026-W10'--",
    ]) {
      const res = await u.agent.get(PATH).query({ week });
      expect(res.status, week).toBe(400);
    }
    expect((await u.agent.get(`${PATH}?week=2026-W10&week=2026-W11`)).status).toBe(400);
  });

  it('refuses the next week until it begins at the start hour of the user', async () => {
    const u = await ctx.createUser();
    const at = (iso: string) => reports.weekly(u.id, '2026-W26', new Date(iso));
    await expect(at('2026-06-22T01:59:59Z')).rejects.toMatchObject({ status: 400 });
    expect((await at('2026-06-22T02:00:00Z')).running).toBe(true); // Monday 04:00 in Berlin
    const byDefault = async (iso: string) =>
      (await reports.weekly(u.id, undefined, new Date(iso))).week;
    expect(await byDefault('2026-06-22T01:59:59Z')).toBe('2026-W24');
    expect(await byDefault('2026-06-22T02:00:00Z')).toBe('2026-W25');
    await set(u, { timeZone: 'Pacific/Auckland', dayStartHour: 0 });
    expect(await byDefault('2026-06-21T12:00:00Z')).toBe('2026-W25'); // Monday has begun there
  });

  it('counts a hand-made week: words learned, undone answers, categories, articles', async () => {
    const u = await ctx.createUser();
    const [a, b, c, late] = await makeNotes(u, 4);
    const [w] = await makeNotes(u, 1, { category: 'Work' });
    // a: learned at once. b: learned, but the answer was undone. c: still in the learning steps.
    await answer(u, a!.cardId, '2026-06-16T10:00:00Z', 'easy');
    await undo(
      u,
      await answer(u, b!.cardId, '2026-06-16T10:01:00Z', 'easy'),
      '2026-06-16T10:02:00Z',
    );
    await answer(u, c!.cardId, '2026-06-17T10:00:00Z', 'again');
    // Learned the week before, uploaded only now; reviewed in the week.
    await answer(u, w!.cardId, '2026-06-20T10:00:00Z', 'good');
    await answer(u, w!.cardId, '2026-06-12T10:00:00Z', 'easy');
    // Monday 03:59 in Berlin still belongs to Sunday.
    await answer(u, late!.cardId, '2026-06-22T01:59:00Z', 'easy');
    for (let i = 0; i < 20; i++) await quiz(u, a!.noteId, '2026-06-18T10:00:00Z', i < 18);
    await quiz(u, a!.noteId, '2026-06-22T02:00:00Z', false); // next week
    await quiz(u, a!.noteId, '2026-06-18T10:00:00Z', false, 'listening');

    const r = weeklyReportSchema.parse(await reports.weekly(u.id, undefined, NOW));
    expect(r).toMatchObject({
      week: '2026-W25',
      previousWeek: '2026-W24',
      figures: {
        reviews: 4,
        activeDays: 4,
        wordsLearned: 2,
        retention: { passed: 1, reviews: 1, ratio: null },
      },
      articles: { correct: 18, answers: 20, ratio: 0.9 },
      categories: { weakest: null, compared: 0, withoutCategory: 0 },
    });
    expect((await reports.weekly(u.id, '2026-W24', NOW)).figures).toMatchObject({
      reviews: 1,
      wordsLearned: 1,
    });

    // Deleting a word later does not rewrite the week.
    await u.agent.delete(`/api/notes/${a!.noteId}`);
    const after = await reports.weekly(u.id, undefined, NOW);
    expect(after.figures).toEqual(r.figures);
    // Counting never writes.
    expect(await reports.weekly(u.id, undefined, NOW)).toEqual(after);
  });

  it('names the weakest category from the categories of the words', async () => {
    const u = await ctx.createUser();
    const [work] = await makeNotes(u, 1, { category: 'Work' });
    const [uni] = await makeNotes(u, 1, { category: 'University' });
    const [none] = await makeNotes(u, 1);
    // Every answer on a learned card, as an importer would store it.
    const insert = (cardId: string, n: number, again: number) =>
      ctx.db.insert(reviewLog).values(
        Array.from({ length: n }, (_, i) => ({
          userId: u.id,
          cardId,
          clientReviewId: randomUUID(),
          kind: 'import' as const,
          rating: i % n < again ? ('again' as const) : ('good' as const),
          reviewedAt: new Date(Date.parse('2026-06-16T10:00:00Z') + i * 60_000),
          receivedAt: new Date(Date.parse('2026-06-16T10:00:00Z') + i * 60_000),
          stateBefore: { state: 'review' },
          stateAfter: { state: 'review' },
        })),
      );
    await insert(work!.cardId, 10, 4);
    await insert(uni!.cardId, 10, 1);
    await insert(none!.cardId, 3, 3);
    expect((await reports.weekly(u.id, undefined, NOW)).categories).toEqual({
      weakest: { name: 'Work', passed: 6, reviews: 10, ratio: 0.6 },
      compared: 2,
      withoutCategory: 3,
    });
  });

  it('never contains anything of another user', async () => {
    const a = await ctx.createUser();
    const b = await ctx.createUser();
    const cards = await makeNotes(a, 3, { category: 'Work' });
    for (const c of cards) {
      await answer(a, c.cardId, '2026-06-16T10:00:00Z', 'easy');
      await quiz(a, c.noteId, '2026-06-16T10:00:00Z', true);
    }
    await ctx.db
      .update(card)
      .set({ isLeech: true, due: new Date('2026-06-25T10:00:00Z') })
      .where(eq(card.ownerId, a.id));

    const mine = await reports.weekly(a.id, undefined, NOW);
    expect(mine).toMatchObject({
      figures: { reviews: 3, wordsLearned: 3 },
      articles: { answers: 3 },
      ahead: { due: 3 },
      now: { leeches: 3 },
    });
    const theirs = await reports.weekly(b.id, undefined, NOW);
    expect(theirs).toMatchObject({
      figures: { reviews: 0, activeDays: 0, wordsLearned: 0 },
      articles: { answers: 0 },
      ahead: { due: 0 },
      now: { leeches: 0, newCards: 0 },
      previousWeek: null,
      suggestion: 'first-words',
    });

    // An undo of B that names an answer of A changes nothing for A.
    const [log] = await ctx.db.select().from(reviewLog).where(eq(reviewLog.userId, a.id)).limit(1);
    const [own] = await makeNotes(b, 1);
    await ctx.db.insert(reviewLog).values({
      userId: b.id,
      cardId: own!.cardId,
      clientReviewId: randomUUID(),
      kind: 'undo',
      undoesReviewId: log!.clientReviewId,
      reviewedAt: NOW,
    });
    expect((await reports.weekly(a.id, undefined, NOW)).figures).toEqual(mine.figures);
  });
});

describe('the report and the statistics page', () => {
  it('agree for every week of a random history', { timeout: 90_000 }, async () => {
    const u = await ctx.createUser();
    const cards = [
      ...(await makeNotes(u, 4, { category: 'Work' })),
      ...(await makeNotes(u, 4, { category: 'University' })),
    ];
    let seed = 7;
    const rnd = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
    const ratings: Rating[] = ['again', 'hard', 'good', 'good', 'easy'];
    // Six weeks around the clock change, with undone and late answers.
    let t = Date.parse('2026-03-02T05:00:00Z');
    const now = new Date('2026-04-10T19:00:00Z');
    while (t < now.getTime() - DAY / 2) {
      const at = new Date(t - (rnd() < 0.1 ? 40 * 3600_000 : 0)).toISOString();
      const id = await answer(
        u,
        cards[Math.floor(rnd() * cards.length)]!.cardId,
        at,
        ratings[Math.floor(rnd() * ratings.length)],
      );
      if (rnd() < 0.12) await undo(u, id, at);
      t += (0.5 + rnd() * 8) * 3600_000;
    }
    const page = await stats.details(u.id, now);
    let words = 0;
    for (const w of page.weeks.slice(-8)) {
      const { year, number } = isoWeekSql(w.start);
      const r = await reports.weekly(u.id, `${year}-W${number}`, now);
      expect(r.start).toBe(w.start);
      expect(r.figures).toMatchObject({
        reviews: w.reviews,
        activeDays: w.activeDays,
        retention: { passed: w.retentionPassed, reviews: w.retentionReviews, ratio: w.retention },
      });
      expect(r.ahead).toMatchObject({
        due: page.summary.forecast.slice(0, 7).reduce((n, d) => n + d.due, 0),
        overdue: page.overdue,
      });
      // The number of answers again, straight from the log.
      const { rows } = await ctx.db.execute<{ n: number }>(sql`
        select count(*)::int as n from review_log r
        where r.user_id = ${u.id} and r.kind = 'review'
          and to_char((r.reviewed_at at time zone 'Europe/Berlin') - interval '4 hours', 'IYYY-"W"IW') = ${r.week}
          and not exists (select 1 from review_log x where x.user_id = r.user_id and x.kind = 'undo'
                            and x.undoes_review_id = r.client_review_id)`);
      expect(r.figures.reviews).toBe(rows[0]!.n);
      words += r.figures.wordsLearned;
    }
    // Every word that is past the learning steps was learned in exactly one of the weeks.
    expect(words).toBeGreaterThan(3);
    expect(words).toBeGreaterThanOrEqual(page.learnedWords);
    expect(words).toBeLessThanOrEqual(8);
  });
});

/** ISO year and week of a Monday, computed without the code under test. */
function isoWeekSql(monday: string) {
  const thursday = new Date(Date.parse(monday) + 3 * DAY);
  const jan1 = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const number = Math.ceil(((thursday.getTime() - jan1) / DAY + 1) / 7);
  return { year: thursday.getUTCFullYear(), number: String(number).padStart(2, '0') };
}

describe('gentle streaks in /api/stats', () => {
  it('recomputes the whole history when the setting changes', async () => {
    const u = await ctx.createUser();
    const [c] = await makeNotes(u, 1);
    // Week 25: Mon, Tue, Thu to Sun. Week 26: Mon, Wed (today).
    for (const day of [15, 16, 18, 19, 20, 21, 22, 24])
      await answer(u, c!.cardId, `2026-06-${day}T08:00:00Z`);
    const read = async () => statsPageSchema.parse(await stats.details(u.id, NOW));

    const off = await read();
    expect(off.summary).toMatchObject({ streakDays: 1, longestStreakDays: 5 });
    expect(off.streak).toEqual({ restDayOn: false, restDays: [], usedThisWeek: null });

    await set(u, { streakRestDay: true });
    const on = await read();
    expect(on.summary).toMatchObject({ streakDays: 8, longestStreakDays: 8 });
    expect(on.streak).toEqual({
      restDayOn: true,
      restDays: ['2026-06-17', '2026-06-23'],
      usedThisWeek: '2026-06-23',
    });
    // Nothing but the streak depends on the setting.
    expect({ ...on, streak: 0, summary: 0 }).toEqual({ ...off, streak: 0, summary: 0 });

    await set(u, { streakRestDay: false });
    expect(await read()).toEqual(off);
  });

  it('is part of the details route, for the signed-in user only', async () => {
    const a = await ctx.createUser();
    const b = await ctx.createUser();
    const [c] = await makeNotes(a, 1);
    await set(a, { streakRestDay: true });
    const at = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY);
    for (const n of [30, 29, 0]) await answer(a, c!.cardId, at(n), 'easy');
    await ctx.db
      .update(note)
      .set({ category: 'Work' })
      .where(and(eq(note.id, c!.noteId), eq(note.ownerId, a.id)));
    const mine = statsPageSchema.parse((await a.agent.get('/api/stats/details')).body);
    expect(mine).toMatchObject({ learnedWords: 1, streak: { restDayOn: true } });
    const theirs = statsPageSchema.parse((await b.agent.get('/api/stats/details')).body);
    expect(theirs).toMatchObject({
      learnedWords: 0,
      streak: { restDayOn: false, restDays: [], usedThisWeek: null },
    });
  });
});
