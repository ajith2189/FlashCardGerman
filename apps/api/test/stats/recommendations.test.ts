import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { recommendationSchema } from '@gvs/shared';
import {
  card,
  dictionaryEntry,
  dictionaryForm,
  note,
  recommendation,
  reviewLog,
  wordFrequency,
} from '../../src/db/schema.js';
import {
  AiGenerationFailedError,
  AiLimitExceededError,
  AiNotConfiguredError,
} from '../../src/modules/ai/errors.js';
import { createLexiconService } from '../../src/modules/lexicon/service.js';
import {
  diversify,
  rankCandidates,
  type Candidate,
  type Profile,
} from '../../src/modules/stats/rank.js';
import { createRecommendationService } from '../../src/modules/stats/recommendations.js';
import {
  recommendationListSchema,
  type RecommendationItem,
} from '../../src/modules/stats/schemas.js';
import { TOPIC_WORDS, topicOf } from '../../src/modules/stats/topics.js';
import { createTestContext } from '../helpers.js';

const t = createTestContext();
const wipe = () =>
  t.db.execute(sql`truncate dictionary_entry, word_frequency, provider_config cascade`);

type Entry = {
  lemma: string;
  pos?: string;
  article?: 'der' | 'die' | 'das';
  plural?: string;
  en?: string | null;
  rank?: number;
};
/** Small dictionary. Order of `rank` is the frequency list. */
const ENTRIES: Entry[] = [
  { lemma: 'Brot', article: 'das', plural: 'Brote', en: 'bread', rank: 900 },
  { lemma: 'Milch', article: 'die', en: 'milk', rank: 1100 },
  { lemma: 'Käse', article: 'der', plural: 'Käse', en: 'cheese', rank: 1400 },
  { lemma: 'Butter', article: 'die', en: 'butter', rank: 1300 },
  { lemma: 'Hilfe', article: 'die', plural: 'Hilfen', en: 'help', rank: 250 },
  { lemma: 'Arzt', article: 'der', plural: 'Ärzte', en: 'doctor', rank: 600 },
  { lemma: 'Zug', article: 'der', plural: 'Züge', en: 'train', rank: 500 },
  { lemma: 'gehen', pos: 'verb', en: 'to go', rank: 60 },
  { lemma: 'kochen', pos: 'verb', en: 'to cook', rank: 1200 },
  { lemma: 'Regierung', article: 'die', plural: 'Regierungen', en: 'government', rank: 120 },
  // Not to be offered: no gender, two genders, no meaning, a name.
  { lemma: 'Butterbrot', en: 'bread and butter', rank: 10 },
  { lemma: 'See', article: 'der', en: 'lake', rank: 11 },
  { lemma: 'See', article: 'die', en: 'sea' },
  { lemma: 'Apfel', article: 'der', en: null, rank: 12 },
  { lemma: 'Berlin', pos: 'name', en: 'Berlin', rank: 13 },
];

beforeAll(async () => {
  await wipe();
  for (const e of ENTRIES) {
    const pos = e.pos ?? 'noun';
    const [row] = await t.db
      .insert(dictionaryEntry)
      .values({
        lemma: e.lemma,
        lemmaNormalised: e.lemma.toLowerCase(),
        pos,
        article: e.article ?? null,
        plurals: e.plural ? [e.plural] : [],
        senses: e.en ? [{ glosses: [e.en], tags: [] }] : [{ glosses: [], tags: [] }],
        source: 'en-wiktionary',
      })
      .returning({ id: dictionaryEntry.id });
    if (e.plural)
      await t.db.insert(dictionaryForm).values({
        entryId: row!.id,
        form: e.plural,
        formNormalised: e.plural.toLowerCase(),
        tags: ['plural'],
      });
    if (e.rank)
      await t.db.insert(wordFrequency).values({
        lemma: e.lemma,
        lemmaNormalised: e.lemma.toLowerCase(),
        rank: e.rank,
        band: e.rank <= 700 ? 1 : 2,
        source: 'test',
      });
  }
});
afterAll(async () => {
  await wipe();
  await t.close();
});

type User = Awaited<ReturnType<typeof t.createUser>>;
let u: User;
let deckId: string;
beforeEach(async () => {
  u = await t.createUser();
  deckId = (await u.agent.post('/api/decks').send({ name: 'My words' })).body.id;
});

const addNote = (body: Record<string, unknown>, who = u, deck = deckId) =>
  who.agent.post('/api/notes').send({ deckId: deck, wordType: 'noun', ...body });
const get = async (query = '?limit=24', who = u) => {
  const res = await who.agent.get(`/api/stats/recommendations${query}`);
  expect(res.status).toBe(200);
  return recommendationListSchema.parse(res.body);
};
const words = (items: RecommendationItem[]) => items.map((i) => i.german);
const add = (id: string, deck = deckId, who = u) =>
  who.agent.post(`/api/stats/recommendations/${id}/add`).send({ deckId: deck });
const dismiss = (id: string, who = u) =>
  who.agent.post(`/api/stats/recommendations/${id}/dismiss`).send({});
const notesOf = (userId: string) =>
  t.db
    .select()
    .from(note)
    .where(and(eq(note.ownerId, userId), isNull(note.deletedAt)));

describe('rule-based recommendations', () => {
  it('work without any AI provider and follow the shared contract', async () => {
    const list = await get();
    expect(list).toMatchObject({
      dictionaryReady: true,
      frequencyReady: true,
      aiAvailable: false,
      aiUsed: false,
    });
    for (const i of list.items) recommendationSchema.parse(i);
    expect(list.items.find((i) => i.german === 'Zug')).toMatchObject({
      article: 'der',
      plural: 'Züge',
      english: 'train',
      category: 'Transportation',
      cefrLevel: 'A1',
      cefrEstimated: true,
      status: 'open',
      wordType: 'noun',
    });
  });

  it('take facts only from the dictionary and leave out unclear words', async () => {
    const list = await get();
    for (const missing of ['Butterbrot', 'See', 'Apfel', 'Berlin'])
      expect(words(list.items)).not.toContain(missing);
    for (const i of list.items) {
      const e = ENTRIES.find((x) => x.lemma === i.german)!;
      expect([i.article, i.plural, i.english]).toEqual([e.article ?? null, e.plural ?? null, e.en]);
    }
  });

  it('never add anything by themselves', async () => {
    await get();
    await get();
    expect(await notesOf(u.id)).toHaveLength(0);
  });

  it('put survival words first for a beginner and explain a gap truthfully', async () => {
    const list = await get('?limit=3');
    expect(words(list.items).slice(0, 1)).toEqual(['Hilfe']);
    expect(list.items[0]!.reason).toBe(
      'You have no words from the topic Survival in Germany yet. It is number 250 in the frequency list.',
    );
  });

  it('follow the topics of the user and name words that really are in the decks', async () => {
    await addNote({ german: 'Brot', english: 'bread', article: 'das' });
    await addNote({ german: 'Milch', english: 'milk', article: 'die' });
    const items = (await get()).items;
    const cheese = items.find((i) => i.german === 'Käse')!;
    expect(cheese.reason).toBe(
      'You have “Milch” and “Brot” in your decks. “Käse” belongs to the same topic, Restaurants and food. It is number 1400 in the frequency list.',
    );
    expect(words(items)).not.toContain('Brot');
    expect(words(items).indexOf('Käse')).toBeLessThan(words(items).indexOf('Regierung'));
  });

  it('exclude words in the decks, also when they were saved as an inflected form', async () => {
    await addNote({ german: 'Züge', english: 'trains', article: 'die' });
    await addNote({ german: 'gehen', english: 'to go', wordType: 'verb', infinitive: 'gehen' });
    const list = words((await get()).items);
    expect(list).not.toContain('Zug');
    expect(list).not.toContain('gehen');
  });

  it('filter by category and validate the query', async () => {
    const list = await get('?category=Transportation');
    expect(words(list.items)).toEqual(['Zug']);
    expect((await u.agent.get('/api/stats/recommendations?category=Nope')).status).toBe(400);
    expect((await u.agent.get('/api/stats/recommendations?limit=500')).status).toBe(400);
  });

  it('prefer verbs when the review log shows trouble with them', async () => {
    const verb = await addNote({ german: 'laufen', english: 'to run', wordType: 'verb' });
    const noun = await addNote({ german: 'Tisch', english: 'table', article: 'der' });
    const log = (cardId: string, again: number) =>
      t.db.insert(reviewLog).values(
        Array.from({ length: 12 }, (_, i) => ({
          userId: u.id,
          cardId,
          clientReviewId: randomUUID(),
          kind: 'review' as const,
          rating: i < again ? ('again' as const) : ('good' as const),
          reviewedAt: new Date(Date.now() - (i + 1) * 3600_000),
        })),
      );
    await log(verb.body.cards[0].id, 5);
    await log(noun.body.cards[0].id, 1);
    const item = (await get()).items.find((i) => i.german === 'gehen')!;
    expect(item.reason).toBe(
      'In the last 90 days you answered Again on 5 of 12 verb reviews, so verbs come first. It is number 60 in the frequency list.',
    );
  });

  it('say so when no dictionary has been imported', async () => {
    await t.db
      .transaction(async (tx) => {
        // Rolled back, so the other tests keep their dictionary.
        await tx.execute(sql`truncate dictionary_entry, word_frequency cascade`);
        const service = createRecommendationService(
          { db: tx as never, services: t.ctx.services },
          {
            lexicon: createLexiconService(tx as never),
            ai: { availableProviders: async () => [], generate: () => Promise.reject(new Error()) },
          },
        );
        const list = await service.list(u.id, { limit: 5 }, { ai: false });
        expect(list).toMatchObject({ items: [], dictionaryReady: false, frequencyReady: false });
        throw new Error('rollback');
      })
      .catch((e: Error) => {
        if (e.message !== 'rollback') throw e;
      });
  });
});

describe('dismiss', () => {
  it('hides the word for good, is repeatable and does not affect others', async () => {
    const item = (await get()).items.find((i) => i.german === 'Zug')!;
    for (let i = 0; i < 2; i++) {
      const res = await dismiss(item.id);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ id: item.id, status: 'dismissed' });
    }
    expect(words((await get()).items)).not.toContain('Zug');
    const other = await t.createUser();
    expect(words((await get('?limit=24', other)).items)).toContain('Zug');
  });
});

describe('add', () => {
  const zug = async (who = u) =>
    (await get('?limit=24', who)).items.find((i) => i.german === 'Zug')!;

  it('saves exactly the facts that were shown, with their source', async () => {
    const item = await zug();
    const res = await add(item.id);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ created: true, recommendation: { status: 'added' } });
    const saved = (await u.agent.get(`/api/notes/${res.body.noteId}`)).body;
    expect(saved).toMatchObject({
      deckId,
      german: item.german,
      article: item.article,
      plural: item.plural,
      english: item.english,
      category: item.category,
      cefrLevel: item.cefrLevel,
      cefrEstimated: true,
      wordType: 'noun',
      examples: [],
    });
    expect(saved.fieldMeta.article.source).toBe('dictionary');
    expect(saved.sources[0]).toMatchObject({ name: 'Wiktionary', licence: 'CC BY-SA 4.0' });
    expect(saved.cards).toHaveLength(1);
    expect(words((await get()).items)).not.toContain('Zug');
  });

  it('creates one note for repeated and parallel requests', async () => {
    const { id } = await zug();
    const all = await Promise.all(Array.from({ length: 15 }, () => add(id)));
    expect(all.filter((r) => r.status === 201)).toHaveLength(1);
    expect(all.filter((r) => r.status === 200)).toHaveLength(14);
    expect(new Set(all.map((r) => r.body.noteId)).size).toBe(1);
    expect(await notesOf(u.id)).toHaveLength(1);
    expect(await t.db.select().from(card).where(eq(card.ownerId, u.id))).toHaveLength(1);
  });

  it('does not duplicate a word that was added another way', async () => {
    const { id } = await zug();
    const manual = await addNote({ german: 'Zug', english: 'train', article: 'der' });
    const res = await add(id);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ created: false, noteId: manual.body.id });
  });

  it('does not bring back a word the user added and then deleted', async () => {
    const { id } = await zug();
    const first = await add(id);
    await u.agent.delete(`/api/notes/${first.body.noteId}`);
    expect(words((await get()).items)).not.toContain('Zug');
    expect((await add(id)).body).toMatchObject({ created: false, noteId: null });
  });

  it('refuses to save facts that differ from what was shown', async () => {
    const { id } = await zug();
    await t.db.update(recommendation).set({ article: 'das' }).where(eq(recommendation.id, id));
    expect((await add(id)).status).toBe(409);
    expect(await notesOf(u.id)).toHaveLength(0);
  });

  it('validates the body', async () => {
    const { id } = await zug();
    expect((await u.agent.post(`/api/stats/recommendations/${id}/add`).send({})).status).toBe(400);
  });
});

describe('isolation', () => {
  it('needs a session', async () => {
    const id = randomUUID();
    const anon = request(t.app);
    expect((await anon.get('/api/stats/recommendations')).status).toBe(401);
    expect((await anon.post('/api/stats/recommendations/refine').send({})).status).toBe(401);
    expect((await anon.post(`/api/stats/recommendations/${id}/add`).send({})).status).toBe(401);
    expect((await anon.post(`/api/stats/recommendations/${id}/dismiss`).send({})).status).toBe(401);
  });

  it('answers 404 for recommendations and decks of another user', async () => {
    const mine = (await get()).items[0]!;
    const other = await t.createUser();
    const otherDeck = (await other.agent.post('/api/decks').send({ name: 'Theirs' })).body.id;
    expect((await dismiss(mine.id, other)).status).toBe(404);
    expect((await add(mine.id, otherDeck, other)).status).toBe(404);
    expect((await add(mine.id, otherDeck)).status).toBe(404); // own word, foreign deck
    expect((await add('not-a-uuid')).status).toBe(404);
    expect((await dismiss(randomUUID())).status).toBe(404);
    const [row] = await t.db.select().from(recommendation).where(eq(recommendation.id, mine.id));
    expect(row!.status).toBe('new');
    expect(await notesOf(other.id)).toHaveLength(0);
  });

  it('never explains a suggestion with words of another user', async () => {
    const other = await t.createUser();
    const d = (await other.agent.post('/api/decks').send({ name: 'Theirs' })).body.id;
    await addNote({ german: 'Brot', english: 'bread', article: 'das' }, other, d);
    const list = await get();
    expect(words(list.items)).toContain('Brot');
    expect(list.items.map((i) => i.reason).join()).not.toContain('Brot');
  });
});

describe('AI assistance', () => {
  const service = (generate: () => Promise<unknown>) =>
    createRecommendationService(t.ctx, {
      lexicon: createLexiconService(t.db),
      ai: { generate: generate as never, availableProviders: async () => ['gemini'] },
    });

  it('only changes the order: unknown words and facts from the model are ignored', async () => {
    const rules = await service(async () => null).list(u.id, { limit: 24 }, { ai: false });
    const ai = await service(async () => ({
      data: { words: ['Regierung', 'Quatschwort', 'das kochen', 'Regierung'] },
    })).list(u.id, { limit: 24 }, { ai: true });
    expect(ai).toMatchObject({ aiUsed: true, aiNotice: null, aiAvailable: true });
    expect(words(ai.items).slice(0, 2)).toEqual(['Regierung', 'kochen']);
    const byWord = (l: typeof ai) =>
      Object.fromEntries(l.items.map((i) => [i.german, [i.article, i.english, i.reason]]));
    expect(byWord(ai)).toEqual(byWord(rules));
  });

  it.each([
    [new AiNotConfiguredError(), /No AI provider/],
    [new AiLimitExceededError([]), /daily AI limit/],
    [new AiGenerationFailedError([], 'x'), /did not answer/],
  ])('falls back to the rules (%s)', async (error, notice) => {
    const s = service(() => Promise.reject(error));
    const rules = await s.list(u.id, { limit: 5 }, { ai: false });
    const ai = await s.list(u.id, { limit: 5 }, { ai: true });
    expect(words(ai.items)).toEqual(words(rules.items));
    expect(ai.aiUsed).toBe(false);
    expect(ai.aiNotice).toMatch(notice);
  });

  it('falls back over HTTP when nothing is configured', async () => {
    const res = await u.agent.post('/api/stats/recommendations/refine').send({ limit: 4 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ aiUsed: false });
    expect(res.body.items).toHaveLength(4);
  });
});

describe('ranking rules', () => {
  const profile = (over: Partial<Profile> = {}): Profile => ({
    band: 1,
    topicWords: new Map(),
    topicDecks: new Map(),
    verbTrouble: null,
    ...over,
  });
  const c = (lemma: string, rank: number | null, over: Partial<Candidate> = {}): Candidate => ({
    lemma,
    key: lemma.toLowerCase(),
    wordType: 'noun',
    category: 'Everyday German',
    listed: false,
    rank,
    band: rank === null ? null : rank <= 700 ? 1 : rank <= 1500 ? 2 : 3,
    ...over,
  });

  it('prefer frequent words at the level of the user, with a stable order', () => {
    const list = [c('B', 100), c('A', 100), c('C', 650), c('D', 2500)];
    const order = (p: Profile) => rankCandidates(list, p).map((x) => x.lemma);
    expect(order(profile())).toEqual(['A', 'B', 'C', 'D']);
    expect(rankCandidates([...list].reverse(), profile()).map((x) => x.lemma)).toEqual(
      order(profile()),
    );
  });

  it('use a deck as evidence only when there are no words of the topic', () => {
    const food = c('Käse', null, { listed: true, category: 'Restaurants and food' });
    const [r] = rankCandidates(
      [food],
      profile({ topicDecks: new Map([['Restaurants and food', 'Restaurant']]) }),
    );
    expect(r!.reason).toBe('It fits the topic of your deck “Restaurant”.');
  });

  it('do not let one topic fill the list', () => {
    const ranked = rankCandidates(
      ['a', 'b', 'c'].map((l, i) => c(l, 10 + i)).concat(c('z', 600, { category: 'Work' })),
      profile(),
    );
    expect(diversify(ranked, 2).map((x) => x.lemma)).toEqual(['a', 'b', 'z', 'c']);
  });

  it('have a topic list with plain lemmas only', () => {
    for (const w of Object.values(TOPIC_WORDS).flat()) expect(w).toMatch(/^\p{L}+$/u);
    expect(topicOf('brot')).toEqual({ lemma: 'Brot', category: 'Restaurants and food' });
  });
});
