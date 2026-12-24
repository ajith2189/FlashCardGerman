import { randomUUID } from 'node:crypto';
import { asc, eq, sql } from 'drizzle-orm';
import type { SyncPullResult, SyncPushResult } from '@gvs/shared';
import { card } from '../../src/db/schema.js';
import type { Db } from '../../src/db/client.js';
import type { createTestContext } from '../helpers.js';

export type Agent = Awaited<
  ReturnType<ReturnType<typeof createTestContext>['createUser']>
>['agent'];

export async function makeDeck(
  agent: Agent,
  words: string[],
  opts: { name?: string; reverse?: boolean } = {},
) {
  const deck = (
    await agent
      .post('/api/decks')
      .send({ name: opts.name ?? `Deck ${randomUUID()}`, reverseEnabled: opts.reverse ?? false })
  ).body as { id: string; name: string };
  const notes: Array<{ id: string; cards: Array<{ id: string }> }> = [];
  for (const german of words) {
    const res = await agent.post('/api/notes').send({
      deckId: deck.id,
      german,
      english: `english ${german}`,
      wordType: 'other',
      examples: [{ german: `${german} ist hier.`, english: `${german} is here.` }],
    });
    if (res.status !== 201) throw new Error(`note failed: ${res.status}`);
    notes.push(res.body);
  }
  return { deck, notes, cardIds: notes.map((n) => n.cards[0]!.id) };
}

export const review = (
  cardId: string,
  at: Date | string,
  rating: 'again' | 'hard' | 'good' | 'easy' = 'good',
  clientReviewId: string = randomUUID(),
) => ({
  kind: 'review' as const,
  clientReviewId,
  cardId,
  rating,
  reviewedAt: new Date(at).toISOString(),
});

export const undo = (
  target: string,
  at: Date | string = new Date(),
  id: string = randomUUID(),
) => ({
  kind: 'undo' as const,
  clientReviewId: id,
  undoesClientReviewId: target,
  at: new Date(at).toISOString(),
});

export async function push(agent: Agent, events: unknown[]): Promise<SyncPushResult> {
  const res = await agent.post('/api/sync/push').send({ events });
  if (res.status !== 200) throw new Error(`push failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

export async function pullPage(
  agent: Agent,
  cursor?: string,
  limit = 500,
): Promise<SyncPullResult> {
  const res = await agent.get('/api/sync/pull').query({ limit, ...(cursor ? { cursor } : {}) });
  if (res.status !== 200) throw new Error(`pull failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

/**
 * Waits until every transaction started so far has finished. Transaction ids are shared by all databases of the
 * server, so an open transaction of another test run makes a pull repeat rows. That is correct, but it would break
 * tests that expect exactly the changed rows.
 */
export async function settled(db: Db): Promise<void> {
  const now = await db.execute<{ x: string }>(sql`select pg_current_xact_id()::text as x`);
  const deadline = Date.now() + 4000;
  for (;;) {
    const res = await db.execute<{ ok: boolean }>(
      sql`select pg_snapshot_xmin(pg_current_snapshot())::text::bigint > ${now.rows[0]!.x}::bigint as ok`,
    );
    if (res.rows[0]!.ok) return;
    if (Date.now() > deadline) throw new Error('Another transaction on this server stays open.');
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Follows the cursor until `hasMore` is false. */
export async function pullAll(agent: Agent, cursor?: string, limit = 500) {
  const out: Omit<SyncPullResult, 'hasMore'> & { pages: number } = {
    cursor: cursor ?? '',
    decks: [],
    notes: [],
    cards: [],
    media: [],
    pages: 0,
  };
  for (let more = true; more;) {
    const page = await pullPage(agent, out.cursor || undefined, limit);
    out.decks.push(...page.decks);
    out.notes.push(...page.notes);
    out.cards.push(...page.cards);
    out.media.push(...page.media);
    out.cursor = page.cursor;
    out.pages += 1;
    more = page.hasMore;
  }
  return out;
}

export const cardRow = async (db: Db, id: string) =>
  (await db.select().from(card).where(eq(card.id, id)).orderBy(asc(card.id)))[0]!;

export const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
export const daysAgo = (n: number) => minutesAgo(n * 1440);
