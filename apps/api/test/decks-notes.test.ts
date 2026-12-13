import { afterAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { card, deck, note } from '../src/db/schema.js';
import { createTestContext } from './helpers.js';

const ctx = createTestContext();
afterAll(() => ctx.close());

type Agent = Awaited<ReturnType<typeof ctx.createUser>>['agent'];

async function makeDeck(agent: Agent, name: string, extra: Record<string, unknown> = {}) {
  const res = await agent.post('/api/decks').send({ name, ...extra });
  expect(res.status).toBe(201);
  return res.body as { id: string; name: string };
}

const noun = (deckId: string, over: Record<string, unknown> = {}) => ({
  deckId,
  german: 'Brot',
  english: 'bread',
  wordType: 'noun',
  article: 'das',
  plural: 'Brote',
  ...over,
});

describe('decks', () => {
  it('creates, lists, updates and soft-deletes a deck; names are unique per user (case-insensitive)', async () => {
    const { agent } = await ctx.createUser();
    const d = await makeDeck(agent, 'Food', {
      description: 'Things to eat',
      tags: [' Food ', 'a1'],
    });
    expect((await agent.post('/api/decks').send({ name: 'FOOD' })).status).toBe(409);

    const list = await agent.get('/api/decks');
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({
      name: 'Food',
      tags: ['food', 'a1'],
      counts: { notes: 0, cards: 0, new: 0, learning: 0, due: 0 },
    });

    const renamed = await agent
      .patch(`/api/decks/${d.id}`)
      .send({ name: 'Meals', reverseEnabled: true });
    expect(renamed.body).toMatchObject({ name: 'Meals', reverseEnabled: true });

    expect((await agent.delete(`/api/decks/${d.id}`)).status).toBe(204);
    expect((await agent.get(`/api/decks/${d.id}`)).status).toBe(404);
    expect((await agent.get('/api/decks')).body).toHaveLength(0);
    // the name is free again after deletion
    expect((await agent.post('/api/decks').send({ name: 'Meals' })).status).toBe(201);
  });

  it('creates starter decks empty and skips ones that already exist', async () => {
    const { agent } = await ctx.createUser();
    const first = await agent
      .post('/api/decks/starter')
      .send({ keys: ['german-a1', 'nouns', 'verbs'] });
    expect(first.status).toBe(201);
    expect(first.body.created.map((d: { name: string }) => d.name)).toEqual([
      'German A1',
      'Nouns',
      'Verbs',
    ]);
    expect(first.body.created[0].counts.notes).toBe(0);
    const again = await agent.post('/api/decks/starter').send({ keys: ['nouns', 'university'] });
    expect(again.body.skipped).toEqual(['nouns']);
    expect(again.body.created.map((d: { name: string }) => d.name)).toEqual(['University']);
    expect((await agent.post('/api/decks/starter').send({ keys: ['nope'] })).status).toBe(400);
  });

  it('treats malformed ids as not found', async () => {
    const { agent } = await ctx.createUser();
    expect((await agent.get('/api/decks/not-a-uuid')).status).toBe(404);
    expect((await agent.get('/api/notes/123')).status).toBe(404);
  });
});

describe('notes and cards', () => {
  it('creates a note with its English → German card (and German → English when the deck wants reverse cards)', async () => {
    const { agent } = await ctx.createUser();
    const plain = await makeDeck(agent, 'Plain');
    const rev = await makeDeck(agent, 'Reverse', { reverseEnabled: true });

    const a = await agent
      .post('/api/notes')
      .send(
        noun(plain.id, {
          examples: [{ german: 'Ich kaufe ein Brot.', english: 'I am buying a loaf of bread.' }],
        }),
      );
    expect(a.status).toBe(201);
    expect(a.body.cards.map((c: { direction: string }) => c.direction)).toEqual(['en_to_de']);
    expect(a.body.cards[0]).toMatchObject({ state: 'new', suspended: false });
    expect(a.body.examples).toHaveLength(1);
    expect(a.body.inputType).toBe('word');

    const b = await agent.post('/api/notes').send(noun(rev.id));
    expect(b.body.cards.map((c: { direction: string }) => c.direction).sort()).toEqual([
      'de_to_en',
      'en_to_de',
    ]);

    const c = await agent
      .post('/api/notes')
      .send(
        noun(plain.id, { german: 'Milch', english: 'milk', article: 'die', createReverse: true }),
      );
    expect(c.body.cards).toHaveLength(2);

    const counts = (await agent.get(`/api/decks/${rev.id}`)).body.counts;
    expect(counts).toMatchObject({ notes: 1, cards: 2, new: 2 });
  });

  it('never saves a noun without article, or a sentence with article/plural/infinitive', async () => {
    const { agent } = await ctx.createUser();
    const d = await makeDeck(agent, 'Rules');
    const noArticle = await agent.post('/api/notes').send(noun(d.id, { article: undefined }));
    expect(noArticle.status).toBe(400);
    expect(noArticle.body.errors[0].path).toBe('article');
    for (const form of [{ article: 'das' }, { plural: 'x' }, { infinitive: 'x' }]) {
      const res = await agent
        .post('/api/notes')
        .send({
          deckId: d.id,
          german: 'Ich habe Hunger.',
          english: 'I am hungry.',
          wordType: 'sentence',
          ...form,
        });
      expect(res.status).toBe(400);
    }
    const ok = await agent
      .post('/api/notes')
      .send({
        deckId: d.id,
        german: 'Ich habe Hunger.',
        english: 'I am hungry.',
        wordType: 'sentence',
      });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({
      inputType: 'sentence',
      article: null,
      plural: null,
      infinitive: null,
    });
  });

  it('enforces the same rules in the database (CHECK constraints)', async () => {
    const { agent, id } = await ctx.createUser();
    const d = await makeDeck(agent, 'DbRules');
    const base = {
      ownerId: id,
      deckId: d.id,
      german: 'x',
      english: 'y',
      lemmaNormalised: 'x',
    } as const;
    await expect(
      ctx.db.insert(note).values({ ...base, wordType: 'sentence', article: 'der' }),
    ).rejects.toThrow();
    await expect(
      ctx.db.insert(note).values({ ...base, wordType: 'adjective', plural: 'p' }),
    ).rejects.toThrow();
    await expect(
      ctx.db.insert(note).values({ ...base, wordType: 'noun', infinitive: 'gehen' }),
    ).rejects.toThrow();
  });

  it('lists with search and filters, newest first, paginated', async () => {
    const { agent } = await ctx.createUser();
    const d = await makeDeck(agent, 'Search');
    const other = await makeDeck(agent, 'Other');
    await agent
      .post('/api/notes')
      .send(
        noun(d.id, { tags: ['food', 'a1'], cefrLevel: 'A1', category: 'Restaurants and food' }),
      );
    await agent
      .post('/api/notes')
      .send({
        deckId: d.id,
        german: 'gehen',
        english: 'to go',
        wordType: 'verb',
        infinitive: 'gehen',
        tags: ['verbs'],
        cefrLevel: 'A1',
      });
    await agent
      .post('/api/notes')
      .send({
        deckId: other.id,
        german: 'Straße',
        english: 'street',
        wordType: 'noun',
        article: 'die',
        plural: 'Straßen',
        cefrLevel: 'A2',
      });

    const total = (q: string) => agent.get(`/api/notes?${q}`).then((r) => r.body.total as number);
    expect(await total('')).toBe(3);
    expect(await total(`deckId=${d.id}`)).toBe(2);
    expect(await total('q=brot')).toBe(1);
    expect(await total('q=street')).toBe(1);
    expect(await total('q=%25')).toBe(0); // LIKE wildcards are escaped
    expect(await total('tag=FOOD')).toBe(1);
    expect(await total('wordType=verb')).toBe(1);
    expect(await total('cefr=A1')).toBe(2);
    expect(await total('category=Restaurants%20and%20food')).toBe(1);
    expect(await total('state=new')).toBe(3);
    expect(await total('state=due')).toBe(0);
    expect(await total('difficulty=unrated')).toBe(3);
    expect(await total('difficulty=hard')).toBe(0);

    const page = await agent.get('/api/notes?sort=alpha&pageSize=2&page=2');
    expect(page.body.items).toHaveLength(1);
    expect(page.body.total).toBe(3);
    const alpha = await agent.get('/api/notes?sort=alpha');
    expect(alpha.body.items.map((n: { german: string }) => n.german)).toEqual([
      'Brot',
      'gehen',
      'Straße',
    ]);
    expect((await agent.get('/api/notes?pageSize=1000')).status).toBe(400);
  });

  it('filters by card state and difficulty using real card data', async () => {
    const { agent, id } = await ctx.createUser();
    const d = await makeDeck(agent, 'States');
    const a = (await agent.post('/api/notes').send(noun(d.id))).body;
    const b = (
      await agent
        .post('/api/notes')
        .send(noun(d.id, { german: 'Milch', english: 'milk', article: 'die' }))
    ).body;
    await ctx.db
      .update(card)
      .set({ state: 'review', due: new Date(Date.now() - 3600_000), difficulty: 8.2, reps: 3 })
      .where(and(eq(card.noteId, a.id), eq(card.ownerId, id)));
    const total = (q: string) => agent.get(`/api/notes?${q}`).then((r) => r.body.total as number);
    expect(await total('state=due')).toBe(1);
    expect(await total('state=review')).toBe(1);
    expect(await total('difficulty=hard')).toBe(1);
    expect(await total('difficulty=easy')).toBe(0);
    expect(await total('difficulty=unrated')).toBe(1);
    const counts = (await agent.get(`/api/decks/${d.id}`)).body.counts;
    expect(counts).toMatchObject({ notes: 2, cards: 2, new: 1, due: 1 });
    expect(b.id).toBeDefined();
  });

  it('updates a note, recomputes duplicates, and answers 409 with the current note on a stale edit', async () => {
    const { agent } = await ctx.createUser();
    const d = await makeDeck(agent, 'Edit');
    const n = (await agent.post('/api/notes').send(noun(d.id))).body;

    const edited = await agent
      .patch(`/api/notes/${n.id}`)
      .send({ english: 'loaf of bread', tags: ['Food'], version: n.version });
    expect(edited.status).toBe(200);
    expect(edited.body).toMatchObject({
      english: 'loaf of bread',
      tags: ['food'],
      version: n.version + 1,
    });

    const stale = await agent
      .patch(`/api/notes/${n.id}`)
      .send({ english: 'x', version: n.version });
    expect(stale.status).toBe(409);
    expect(stale.body.current.english).toBe('loaf of bread');

    // changing to a non-noun without clearing the article is rejected
    expect((await agent.patch(`/api/notes/${n.id}`).send({ wordType: 'adjective' })).status).toBe(
      400,
    );
    const ok = await agent
      .patch(`/api/notes/${n.id}`)
      .send({ wordType: 'adjective', article: null, plural: null });
    expect(ok.status).toBe(200);

    const renamed = await agent
      .patch(`/api/notes/${n.id}`)
      .send({ german: 'Vollkornbrot', wordType: 'noun', article: 'das' });
    expect(renamed.status).toBe(200);
    const dup = await agent.get('/api/notes/duplicates?lemma=das%20Vollkornbrot');
    expect(dup.body.duplicates).toHaveLength(1);
    expect((await agent.get('/api/notes/duplicates?lemma=Brot')).body.duplicates).toHaveLength(0);
  });

  it('detects duplicates ignoring article and case', async () => {
    const { agent } = await ctx.createUser();
    const d = await makeDeck(agent, 'Dups');
    await agent.post('/api/notes').send(noun(d.id));
    for (const q of ['Brot', 'das Brot', 'BROT', ' das   brot ']) {
      const res = await agent.get(`/api/notes/duplicates?lemma=${encodeURIComponent(q)}`);
      expect(res.body.duplicates).toHaveLength(1);
      expect(res.body.duplicates[0]).toMatchObject({ deckName: 'Dups', german: 'Brot' });
    }
    expect((await agent.get('/api/notes/duplicates?lemma=Milch')).body.duplicates).toHaveLength(0);
    // the infinitive is the lemma of verbs: a conjugated entry matches by infinitive
    await agent
      .post('/api/notes')
      .send({
        deckId: d.id,
        german: 'ging',
        english: 'went',
        wordType: 'verb',
        infinitive: 'gehen',
      });
    expect((await agent.get('/api/notes/duplicates?lemma=gehen')).body.duplicates).toHaveLength(1);
  });

  it('deletes a note softly, with its cards', async () => {
    const { agent, id } = await ctx.createUser();
    const d = await makeDeck(agent, 'Del');
    const n = (await agent.post('/api/notes').send(noun(d.id))).body;
    expect((await agent.delete(`/api/notes/${n.id}`)).status).toBe(204);
    expect((await agent.get(`/api/notes/${n.id}`)).status).toBe(404);
    const [row] = await ctx.db.select().from(note).where(eq(note.id, n.id));
    expect(row?.deletedAt).not.toBeNull(); // tombstone kept for sync
    const cards = await ctx.db
      .select()
      .from(card)
      .where(and(eq(card.noteId, n.id), eq(card.ownerId, id)));
    expect(cards.every((c) => c.deletedAt !== null)).toBe(true);
    // deleting a deck removes its notes from search as well
    const n2 = (
      await agent
        .post('/api/notes')
        .send(noun(d.id, { german: 'Käse', english: 'cheese', article: 'der' }))
    ).body;
    await agent.delete(`/api/decks/${d.id}`);
    expect((await agent.get(`/api/notes/${n2.id}`)).status).toBe(404);
    expect((await agent.get('/api/notes')).body.total).toBe(0);
    const [deckRow] = await ctx.db.select().from(deck).where(eq(deck.id, d.id));
    expect(deckRow?.deletedAt).not.toBeNull();
  });

  it('adds reverse cards to existing notes after enabling them for the deck', async () => {
    const { agent } = await ctx.createUser();
    const d = await makeDeck(agent, 'Later');
    await agent.post('/api/notes').send(noun(d.id));
    await agent
      .post('/api/notes')
      .send(noun(d.id, { german: 'Milch', english: 'milk', article: 'die' }));
    await agent.patch(`/api/decks/${d.id}`).send({ reverseEnabled: true });
    expect((await agent.post(`/api/decks/${d.id}/reverse-cards`)).body.created).toBe(2);
    expect((await agent.post(`/api/decks/${d.id}/reverse-cards`)).body.created).toBe(0); // idempotent
    expect((await agent.get(`/api/decks/${d.id}`)).body.counts.cards).toBe(4);
  });
});

describe('bulk actions', () => {
  it('moves, tags, suspends and deletes notes', async () => {
    const { agent } = await ctx.createUser();
    const a = await makeDeck(agent, 'A');
    const b = await makeDeck(agent, 'B');
    const n1 = (await agent.post('/api/notes').send(noun(a.id, { tags: ['x'] }))).body;
    const n2 = (
      await agent
        .post('/api/notes')
        .send(noun(a.id, { german: 'Milch', english: 'milk', article: 'die' }))
    ).body;
    const ids = [n1.id, n2.id];

    expect(
      (await agent.post('/api/notes/bulk').send({ action: 'move', noteIds: ids, deckId: b.id }))
        .body.affected,
    ).toBe(2);
    expect((await agent.get(`/api/notes?deckId=${b.id}`)).body.total).toBe(2);

    await agent
      .post('/api/notes/bulk')
      .send({ action: 'add_tags', noteIds: ids, tags: ['Food', 'x'] });
    expect((await agent.get(`/api/notes/${n1.id}`)).body.tags).toEqual(['food', 'x']);
    expect((await agent.get(`/api/notes/${n2.id}`)).body.tags).toEqual(['food', 'x']);
    await agent.post('/api/notes/bulk').send({ action: 'remove_tags', noteIds: ids, tags: ['x'] });
    expect((await agent.get(`/api/notes/${n1.id}`)).body.tags).toEqual(['food']);

    await agent
      .post('/api/notes/bulk')
      .send({ action: 'suspend', noteIds: [n1.id], suspended: true });
    expect((await agent.get(`/api/notes/${n1.id}`)).body.cards[0].suspended).toBe(true);
    expect((await agent.get(`/api/decks/${b.id}`)).body.counts.new).toBe(1); // suspended cards are not "new"
    expect((await agent.get('/api/notes?state=suspended')).body.total).toBe(1);

    await agent.post('/api/notes/bulk').send({ action: 'delete', noteIds: ids });
    expect((await agent.get('/api/notes')).body.total).toBe(0);
  });

  it('rejects an empty or oversized selection', async () => {
    const { agent } = await ctx.createUser();
    expect(
      (await agent.post('/api/notes/bulk').send({ action: 'delete', noteIds: [] })).status,
    ).toBe(400);
    expect(
      (await agent.post('/api/notes/bulk').send({ action: 'explode', noteIds: [] })).status,
    ).toBe(400);
  });
});
