import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { boosterResult, card, mediaAsset, note, noteExample } from '../../src/db/schema.js';
import { createTestContext } from '../helpers.js';

const ctx = createTestContext();
afterAll(() => ctx.close());

type User = Awaited<ReturnType<typeof ctx.createUser>>;

async function noteOf(u: User, deckName = 'Deck') {
  const deck = await u.agent.post('/api/decks').send({ name: deckName });
  expect(deck.status).toBe(201);
  const res = await u.agent.post('/api/notes').send({
    deckId: deck.body.id,
    german: 'Brot',
    english: 'bread',
    article: 'das',
    wordType: 'noun',
    examples: [
      { german: 'Ich kaufe ein Brot.', english: 'I buy a loaf.' },
      { german: 'Das Brot ist frisch.', english: 'The bread is fresh.' },
    ],
  });
  expect(res.status).toBe(201);
  return { deckId: deck.body.id as string, note: res.body };
}

const cloze = {
  text: 'Ich kaufe ein Brot.',
  english: 'I buy a loaf.',
  gaps: [{ start: 14, end: 18 }],
  source: 'user' as const,
  sourceId: null,
  author: null,
  licence: null,
};

describe('booster results', () => {
  const result = (noteId: string) => ({
    clientResultId: randomUUID(),
    kind: 'article-quiz',
    noteId,
    correct: false,
    answer: 'der',
    answeredAt: new Date().toISOString(),
  });

  it('stores a result once, and leaves the cards alone', async () => {
    const u = await ctx.createUser();
    const { note: n } = await noteOf(u);
    const before = await ctx.db.select().from(card).where(eq(card.noteId, n.id));
    const r = result(n.id);
    const first = await u.agent.post('/api/boosters/results').send({ results: [r] });
    expect([first.status, first.body]).toEqual([201, { recorded: 1, duplicates: 0 }]);
    const again = await u.agent.post('/api/boosters/results').send({ results: [r, result(n.id)] });
    expect(again.body).toEqual({ recorded: 1, duplicates: 1 });
    const rows = await ctx.db.select().from(boosterResult).where(eq(boosterResult.userId, u.id));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ correct: false, payload: { answer: 'der' } });
    expect(await ctx.db.select().from(card).where(eq(card.noteId, n.id))).toEqual(before);
  });

  it('refuses another user’s note (404) and stores nothing of that request', async () => {
    const [a, b] = [await ctx.createUser(), await ctx.createUser()];
    const { note: own } = await noteOf(a);
    const { note: foreign } = await noteOf(b);
    const res = await a.agent
      .post('/api/boosters/results')
      .send({ results: [result(own.id), result(foreign.id)] });
    expect(res.status).toBe(404);
    expect(
      await ctx.db.select().from(boosterResult).where(eq(boosterResult.userId, a.id)),
    ).toHaveLength(0);
  });

  it('two users may use the same client id', async () => {
    const [a, b] = [await ctx.createUser(), await ctx.createUser()];
    const id = randomUUID();
    for (const u of [a, b]) {
      const { note: n } = await noteOf(u);
      const res = await u.agent
        .post('/api/boosters/results')
        .send({ results: [{ ...result(n.id), clientResultId: id }] });
      expect(res.body.recorded).toBe(1);
    }
  });
});

describe('memory hooks and gap cards', () => {
  it('reach the owner everywhere, but people a deck is shared with see no memory hook', async () => {
    const [a, b] = [await ctx.createUser(), await ctx.createUser()];
    const { deckId, note: n } = await noteOf(a);
    await ctx.db
      .update(note)
      .set({ memoryHook: 'Brot is broad', memoryHookSource: 'ai' })
      .where(eq(note.id, n.id));
    await ctx.db.insert(card).values({ noteId: n.id, ownerId: a.id, direction: 'cloze', cloze });
    const hook = { text: 'Brot is broad', source: 'ai' };

    expect((await a.agent.get(`/api/notes/${n.id}`)).body.memoryHook).toEqual(hook);
    const queue = (await a.agent.get('/api/study/queue')).body.cards;
    expect(queue.map((c: { cloze: unknown }) => c.cloze)).toEqual(
      expect.arrayContaining([null, cloze]),
    );
    expect(queue[0].note.memoryHook).toEqual(hook);
    const pull = (await a.agent.get('/api/sync/pull')).body;
    expect(pull.notes[0].memoryHook).toEqual(hook);
    expect(pull.cards.map((c: { cloze: unknown }) => c.cloze)).toContainEqual(cloze);

    await a.agent.post(`/api/decks/${deckId}/shares`).send({ email: b.email });
    const shared = await b.agent.get(`/api/shared-decks/${deckId}/notes`);
    expect(shared.body.items[0].german).toBe('Brot');
    expect(shared.body.items[0].memoryHook).toBeNull();

    const copy = await b.agent.post(`/api/shared-decks/${deckId}/copy`).send({});
    const copied = (await b.agent.get(`/api/notes?deckId=${copy.body.id}`)).body.items[0];
    expect(copied.memoryHook).toBeNull();
    expect(copied.cards.map((c: { cloze: unknown }) => c.cloze)).toContainEqual(cloze);
  });

  it('the database refuses a gap card without its sentence', async () => {
    const u = await ctx.createUser();
    const { note: n } = await noteOf(u);
    await expect(
      ctx.db.insert(card).values({ noteId: n.id, ownerId: u.id, direction: 'cloze' }),
    ).rejects.toThrow();
  });
});

describe('editing a note', () => {
  it('keeps the recording of an unchanged example, and drops it when the sentence changes', async () => {
    const u = await ctx.createUser();
    const { note: n } = await noteOf(u);
    const [asset] = await ctx.db
      .insert(mediaAsset)
      .values({ type: 'audio', provider: 'tatoeba', licence: 'CC BY 4.0' })
      .returning({ id: mediaAsset.id });
    await ctx.db
      .update(noteExample)
      .set({ audioAssetId: asset!.id })
      .where(eq(noteExample.noteId, n.id));
    const res = await u.agent.patch(`/api/notes/${n.id}`).send({
      english: 'loaf',
      examples: [
        { german: 'Das Brot ist alt.', english: 'The bread is old.' },
        { german: 'Ich kaufe ein Brot.', english: 'I am buying a loaf.' },
      ],
    });
    expect(res.status).toBe(200);
    expect(res.body.examples.map((e: { audioAssetId: string | null }) => e.audioAssetId)).toEqual([
      null,
      asset!.id,
    ]);
  });
});

describe('whose statement an article is', () => {
  it('becomes the user’s when the user changes it, and stays the AI’s otherwise', async () => {
    const u = await ctx.createUser();
    const { deckId } = await noteOf(u);
    const ai = { source: 'ai', confidence: 0.4, warnings: ['check'], reference: null };
    const created = await u.agent.post('/api/notes').send({
      deckId,
      german: 'Zwirbel',
      english: 'swirl',
      article: 'die',
      wordType: 'noun',
      fieldMeta: { article: ai, english: ai },
    });
    const path = `/api/notes/${created.body.id}`;
    const same = await u.agent.patch(path).send({ article: 'die', english: 'whirl' });
    expect(same.body.fieldMeta.article).toEqual(ai);
    const changed = await u.agent.patch(path).send({ article: 'der' });
    expect(changed.body.fieldMeta.article.source).toBe('user');
    expect(changed.body.fieldMeta.english).toEqual(ai);
  });
});

describe('settings', () => {
  it('changing one setting keeps the others', async () => {
    const u = await ctx.createUser();
    await u.agent.patch('/api/me/settings').send({ newCardsPerDay: 7, theme: 'dark' });
    const res = await u.agent.patch('/api/me/settings').send({ typingMode: true });
    expect(res.body).toMatchObject({ newCardsPerDay: 7, theme: 'dark', typingMode: true });
  });
});
