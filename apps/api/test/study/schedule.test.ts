import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { SCHEDULE_MIN_ANSWERS } from '@gvs/shared';
import type { ScheduleCheck } from '@gvs/shared';
import { getScheduler, newMemory } from '@gvs/study';
import { card, note, reviewLog } from '../../src/db/schema.js';
import { eq } from 'drizzle-orm';
import { createTestContext } from '../helpers.js';

const ctx = createTestContext();
afterAll(() => ctx.close());
type User = Awaited<ReturnType<typeof ctx.createUser>>;

/**
 * Writes the history of a learner who studies on time. Words stay in their memory `factor` times as long as the
 * standard schedule expects.
 */
async function learner(factor: number, words: number): Promise<User> {
  const u = await ctx.createUser();
  const d = (await u.agent.post('/api/decks').send({ name: 'D' })).body as { id: string };
  const notes = await ctx.db
    .insert(note)
    .values(
      Array.from({ length: words }, (_, i) => ({
        ownerId: u.id,
        deckId: d.id,
        german: `w${i}`,
        english: 'x',
        wordType: 'other' as const,
        lemmaNormalised: `w${i}`,
      })),
    )
    .returning({ id: note.id });
  const cards = await ctx.db
    .insert(card)
    .values(notes.map((n) => ({ ownerId: u.id, noteId: n.id })))
    .returning({ id: card.id });
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const scheduler = await getScheduler();
  const start = Date.parse('2025-01-01T10:00:00Z');
  const logs: (typeof reviewLog.$inferInsert)[] = [];
  cards.forEach((c, i) => {
    let at = new Date(start + (i % 100) * 86_400_000);
    let memory = newMemory(at);
    while (at.getTime() < start + 500 * 86_400_000) {
      const days = memory.lastReview
        ? (at.getTime() - Date.parse(memory.lastReview)) / 86_400_000
        : 0;
      const recall = memory.stability
        ? (1 + ((0.9 ** (-1 / 0.1542) - 1) * days) / (memory.stability * factor)) ** -0.1542
        : 0.6;
      const rating = random() > recall ? 'again' : random() < 0.9 ? 'good' : 'easy';
      const next = scheduler.review(memory, rating, at);
      logs.push({
        userId: u.id,
        cardId: c.id,
        clientReviewId: randomUUID(),
        rating,
        reviewedAt: at,
        stateBefore: { ...memory },
        stateAfter: { ...next },
      });
      memory = next;
      at = new Date(memory.due);
    }
  });
  for (let i = 0; i < logs.length; i += 1000)
    await ctx.db.insert(reviewLog).values(logs.slice(i, i + 1000));
  return u;
}
const check = async (u: User) => {
  const res = await u.agent.post('/api/study/schedule/check');
  expect(res.status).toBe(200);
  return res.body as ScheduleCheck;
};
const settingsOf = async (u: User) => (await u.agent.get('/api/me/settings')).body;

describe('personal schedule', () => {
  it('needs a session and enough answers', async () => {
    expect((await request(ctx.app).post('/api/study/schedule/check')).status).toBe(401);
    const u = await ctx.createUser();
    expect(await check(u)).toEqual({
      result: 'not_enough',
      answers: 0,
      needed: SCHEDULE_MIN_ANSWERS,
    });
  });

  it('offers shorter intervals to somebody who forgets fast, and changes nothing before they accept', async () => {
    const [u, other] = [await learner(0.35, 250), await ctx.createUser()];
    const r = await check(u);
    if (r.result !== 'better') throw new Error(r.result);
    expect(r.errorNew).toBeLessThan(r.errorNow);
    expect(r.intervalsNew.at(-1)!).toBeLessThan(r.intervalsNow.at(-1)!);
    expect((await settingsOf(u)).personalSchedule).toBeNull();

    // Somebody else cannot use the proposal, and an unknown one is refused.
    for (const [who, proposalId] of [
      [other, r.proposalId],
      [u, randomUUID()],
    ] as const)
      expect((await who.agent.post('/api/study/schedule/apply').send({ proposalId })).status).toBe(
        409,
      );

    const interval = async () => {
      const [c] = await ctx.db.select().from(card).where(eq(card.ownerId, u.id)).limit(1);
      const res = await u.agent.get(`/api/study/cards/${c!.id}/preview`);
      return Date.parse(res.body.preview.easy) - Date.now();
    };
    const before = await interval();
    const applied = await u.agent
      .post('/api/study/schedule/apply')
      .send({ proposalId: r.proposalId });
    expect(applied.status).toBe(200);
    expect(applied.body.personalSchedule).toMatchObject({ answers: r.answers });
    expect(await interval()).toBeLessThan(before);

    // Ordinary settings neither remove it nor set it.
    const weights = applied.body.personalSchedule.weights as number[];
    const patched = await u.agent
      .patch('/api/me/settings')
      .send({ newCardsPerDay: 7, personalSchedule: null });
    expect(patched.body).toMatchObject({ newCardsPerDay: 7, personalSchedule: { weights } });

    expect((await u.agent.delete('/api/study/schedule')).body.personalSchedule).toBeNull();
    expect(Math.abs((await interval()) - before)).toBeLessThan(60_000);
  });

  it('changes nothing for somebody whom the standard schedule already fits', async () => {
    expect((await check(await learner(1, 400))).result).toBe('no_better');
  });
});
