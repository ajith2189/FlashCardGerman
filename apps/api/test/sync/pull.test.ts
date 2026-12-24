import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { syncPullResultSchema } from '@gvs/shared';
import { mediaAsset, note, noteExample } from '../../src/db/schema.js';
import { createTestContext } from '../helpers.js';
import { makeDeck, minutesAgo, pullAll, pullPage, push, review, settled } from './helpers.js';

const ctx = createTestContext();
afterAll(() => ctx.close());

const ids = (rows: Array<{ id: string }>) => rows.map((r) => r.id).sort();

describe('GET /api/sync/pull', () => {
  it('needs a session and validates its input', async () => {
    const u = await ctx.createUser();
    expect((await request(ctx.app).get('/api/sync/pull')).status).toBe(401);
    expect((await u.agent.get('/api/sync/pull?limit=0')).status).toBe(400);
    expect((await u.agent.get('/api/sync/pull?cursor=nonsense')).status).toBe(400);
  });

  it('downloads everything first, then only changes', async () => {
    const u = await ctx.createUser();
    const { deck, notes, cardIds } = await makeDeck(u.agent, ['Hund', 'Katze']);
    await settled(ctx.db);
    const first = await pullPage(u.agent);
    expect(() => syncPullResultSchema.parse(first)).not.toThrow();
    expect(first.hasMore).toBe(false);
    expect(ids(first.decks)).toEqual([deck.id]);
    expect(ids(first.notes)).toEqual(ids(notes));
    expect(ids(first.cards)).toEqual([...cardIds].sort());
    expect(first.notes[0]!.examples).toHaveLength(1);

    const idle = await pullPage(u.agent, first.cursor);
    expect([idle.decks, idle.notes, idle.cards]).toEqual([[], [], []]);

    await u.agent.patch(`/api/notes/${notes[0]!.id}`).send({ english: 'dog' });
    await push(u.agent, [review(cardIds[1]!, minutesAgo(1))]);
    const delta = await pullPage(u.agent, idle.cursor);
    expect(delta.decks).toEqual([]);
    expect(delta.notes.map((n) => [n.id, n.english])).toEqual([[notes[0]!.id, 'dog']]);
    expect(delta.cards.map((c) => [c.id, c.reps])).toEqual([[cardIds[1], 1]]);
  });

  it('sends suspended cards, moved notes and tombstones', async () => {
    const u = await ctx.createUser();
    const a = await makeDeck(u.agent, ['eins', 'zwei', 'drei']);
    const b = await makeDeck(u.agent, ['vier']);
    await settled(ctx.db);
    const { cursor } = await pullPage(u.agent);
    await u.agent
      .post('/api/notes/bulk')
      .send({ action: 'suspend', noteIds: [a.notes[0]!.id], suspended: true });
    await u.agent
      .post('/api/notes/bulk')
      .send({ action: 'move', noteIds: [a.notes[1]!.id], deckId: b.deck.id });
    await u.agent.delete(`/api/notes/${a.notes[2]!.id}`);
    await settled(ctx.db);
    const d1 = await pullPage(u.agent, cursor);
    expect(d1.cards.find((c) => c.id === a.cardIds[0])).toMatchObject({
      suspended: true,
      deleted: false,
    });
    expect(d1.notes.find((n) => n.id === a.notes[1]!.id)).toMatchObject({ deckId: b.deck.id });
    expect(d1.notes.find((n) => n.id === a.notes[2]!.id)).toMatchObject({ deleted: true });
    expect(d1.cards.find((c) => c.id === a.cardIds[2])).toMatchObject({ deleted: true });

    await u.agent.delete(`/api/decks/${b.deck.id}`);
    const d2 = await pullPage(u.agent, d1.cursor);
    expect(d2.decks).toMatchObject([{ id: b.deck.id, deleted: true }]);
    expect(ids(d2.notes)).toEqual([a.notes[1]!.id, b.notes[0]!.id].sort());
    expect(d2.cards.every((c) => c.deleted)).toBe(true);

    const fresh = await pullPage(u.agent); // a first download has no use for tombstones
    expect([...fresh.decks, ...fresh.notes, ...fresh.cards].some((r) => r.deleted)).toBe(false);
  });

  it('pages with a stable cursor: every row exactly once, whatever the page size', async () => {
    const u = await ctx.createUser();
    const { notes } = await makeDeck(u.agent, ['a1', 'a2', 'a3', 'a4', 'a5'], { reverse: true });
    // one statement gives many rows the same transaction id, so the row id must break the tie
    await u.agent
      .post('/api/notes/bulk')
      .send({ action: 'add_tags', noteIds: notes.map((n) => n.id), tags: ['x'] });
    const whole = await pullPage(u.agent);
    for (const limit of [1, 2, 3, 7]) {
      const paged = await pullAll(u.agent, undefined, limit);
      expect(paged.notes.map((n) => n.id)).toEqual(whole.notes.map((n) => n.id));
      expect(paged.cards.map((c) => c.id)).toEqual(whole.cards.map((c) => c.id));
      expect(paged.pages).toBe(Math.ceil((1 + 5 + 10) / limit));
    }
  });

  it('never misses a change made while pages are being read', async () => {
    const u = await ctx.createUser();
    const { notes } = await makeDeck(u.agent, ['b1', 'b2', 'b3', 'b4']);
    const local = new Map<string, string>();
    const remember = (p: { notes: Array<{ id: string; english: string }> }) =>
      p.notes.forEach((n) => local.set(n.id, n.english));
    let page = await pullPage(u.agent, undefined, 2);
    remember(page);
    for (let i = 0; page.hasMore; i++) {
      const target = notes[i % notes.length]!; // both already delivered and still pending rows
      await u.agent.patch(`/api/notes/${target.id}`).send({ english: `edit ${i}` });
      page = await pullPage(u.agent, page.cursor, 2);
      remember(page);
    }
    remember(await pullAll(u.agent, page.cursor, 2));
    const rows = await ctx.db.select().from(note).where(eq(note.ownerId, u.id));
    expect(Object.fromEntries(local)).toEqual(
      Object.fromEntries(rows.map((r) => [r.id, r.english])),
    );
  });

  it('delivers a transaction that commits after a pull although it is older than the pull', async () => {
    const u = await ctx.createUser();
    const { notes, cardIds } = await makeDeck(u.agent, ['spät', 'später', 'danach']);
    const slow = await ctx.pool.connect();
    try {
      await settled(ctx.db);
      const { cursor } = await pullPage(u.agent);
      await slow.query('begin');
      await slow.query(`update note set english = 'slow', updated_at = now() where id = $1`, [
        notes[0]!.id,
      ]);
      await slow.query('savepoint s'); // rows of a subtransaction carry their own transaction id
      await slow.query(`update note set english = 'nested', updated_at = now() where id = $1`, [
        notes[1]!.id,
      ]);
      await slow.query('release savepoint s');
      await u.agent.patch(`/api/notes/${notes[2]!.id}`).send({ english: 'fast' });
      await push(u.agent, [review(cardIds[2]!, minutesAgo(1))]);

      const during = await pullPage(u.agent, cursor);
      // finished changes are not held back by the open transaction
      expect(during.notes.map((n) => n.english)).toEqual(['fast']);
      expect(during.cards).toHaveLength(1);

      await slow.query('commit');
      await settled(ctx.db);
      const after = await pullPage(u.agent, during.cursor);
      expect(after.notes.map((n) => n.english)).toEqual(expect.arrayContaining(['slow', 'nested']));
      const idle = await pullPage(u.agent, after.cursor);
      expect(idle.notes).toEqual([]);
    } finally {
      slow.release();
    }
  });

  it('delivers a note again when only its example or media row changed', async () => {
    const u = await ctx.createUser();
    const { notes } = await makeDeck(u.agent, ['Bild', 'anders']);
    const [asset] = await ctx.db
      .insert(mediaAsset)
      .values({
        type: 'image',
        provider: 'wikimedia-commons',
        originalUrl: 'https://upload.wikimedia.org/x.jpg',
        licence: 'CC BY 4.0',
        author: 'A',
        cachingAllowed: true,
      })
      .returning();
    await ctx.db.update(note).set({ imageAssetId: asset!.id }).where(eq(note.id, notes[0]!.id));
    await settled(ctx.db);
    const first = await pullPage(u.agent);
    expect(first.media).toMatchObject([
      { id: asset!.id, licence: 'CC BY 4.0', url: 'https://upload.wikimedia.org/x.jpg' },
    ]);
    await ctx.db
      .update(mediaAsset)
      .set({ cachingAllowed: false })
      .where(eq(mediaAsset.id, asset!.id));
    await settled(ctx.db);
    const second = await pullPage(u.agent, first.cursor);
    expect(second.notes.map((n) => n.id)).toEqual([notes[0]!.id]);
    expect(second.media).toHaveLength(1);
    await ctx.db
      .update(noteExample)
      .set({ english: 'changed' })
      .where(eq(noteExample.noteId, notes[1]!.id));
    const third = await pullPage(u.agent, second.cursor);
    expect(third.notes.map((n) => n.examples[0]!.english)).toEqual(['changed']);
  });

  it('isolates users, also with a cursor taken from someone else', async () => {
    const [a, b] = [await ctx.createUser(), await ctx.createUser()];
    const mine = await makeDeck(a.agent, ['meins', 'auch']);
    const theirs = await makeDeck(b.agent, ['deins']);
    const foreignCursor = (await pullPage(a.agent, undefined, 1)).cursor;
    const pulled = await pullAll(b.agent, foreignCursor, 1);
    const everything = JSON.stringify([await pullAll(b.agent), pulled]);
    for (const secret of [mine.deck.id, ...mine.cardIds, ...mine.notes.map((n) => n.id), 'meins'])
      expect(everything).not.toContain(secret);
    expect(everything).toContain(theirs.deck.id);
  });

  it('leaves decks shared by others out of the download', async () => {
    const [a, b] = [await ctx.createUser(), await ctx.createUser()];
    const { deck } = await makeDeck(a.agent, ['geteilt']);
    await a.agent.post(`/api/decks/${deck.id}/shares`).send({ email: b.email });
    expect((await b.agent.get('/api/shared-decks')).body).toHaveLength(1);
    const pulled = await pullAll(b.agent);
    expect([pulled.decks, pulled.notes, pulled.cards]).toEqual([[], [], []]);
  });

  it('answers 410 when the cursor comes from another or a rewound database', async () => {
    const u = await ctx.createUser();
    const { cursor } = await pullPage(u.agent);
    const edit = (change: Record<string, unknown>) =>
      Buffer.from(
        JSON.stringify({
          ...JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')),
          ...change,
        }),
      ).toString('base64url');
    for (const bad of [edit({ db: 'other' }), edit({ from: '99999999999999999' })]) {
      const res = await u.agent.get('/api/sync/pull').query({ cursor: bad });
      expect(res.status).toBe(410);
      expect(res.body.type).toBe('urn:gvs:sync:cursor-expired');
    }
  });
});
