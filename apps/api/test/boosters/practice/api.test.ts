import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import {
  articleQuizSchema,
  confusablesSchema,
  genderMasterySchema,
  listeningDrillSchema,
} from '@gvs/shared';
import {
  boosterResult,
  card,
  confusablePair,
  dictionaryEntry,
  mediaAsset,
  note,
  noteExample,
  tatoebaAudio,
  tatoebaSentence,
} from '../../../src/db/schema.js';
import { createTestContext } from '../../helpers.js';

const ctx = createTestContext();
afterAll(() => ctx.close());

type User = Awaited<ReturnType<typeof ctx.createUser>>;

async function deckOf(u: User, name = `Deck ${randomUUID()}`): Promise<string> {
  const res = await u.agent.post('/api/decks').send({ name });
  expect(res.status).toBe(201);
  return res.body.id;
}

async function add(u: User, deckId: string, body: Record<string, unknown>) {
  const res = await u.agent.post('/api/notes').send({ deckId, english: 'x', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; examples: { id: string; german: string }[] };
}
const noun = (u: User, deckId: string, article: string, german: string, english = german) =>
  add(u, deckId, { german, english, article, wordType: 'noun' });

const answer = (
  u: User,
  noteId: string,
  kind: string,
  correct: boolean,
  text?: string,
  ageDays = 0,
) =>
  u.agent
    .post('/api/boosters/results')
    .send({
      results: [
        {
          clientResultId: randomUUID(),
          kind,
          noteId,
          correct,
          answer: text,
          answeredAt: new Date(Date.now() - ageDays * 86_400_000).toISOString(),
        },
      ],
    })
    .expect(201);

const quiz = async (u: User, query = '') => {
  const res = await u.agent.get(`/api/boosters/article-quiz${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return articleQuizSchema.parse(res.body);
};
const mastery = async (u: User) =>
  genderMasterySchema.parse((await u.agent.get('/api/boosters/gender-mastery')).body);
const listening = async (u: User, query = '') => {
  const res = await u.agent.get(`/api/boosters/listening${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return listeningDrillSchema.parse(res.body);
};
const confusables = async (u: User, query = '') => {
  const res = await u.agent.get(`/api/boosters/confusables${query}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return confusablesSchema.parse(res.body);
};

describe('access', () => {
  it('needs a session', async () => {
    for (const path of ['article-quiz', 'gender-mastery', 'listening', 'confusables'])
      expect((await request(ctx.app).get(`/api/boosters/${path}`)).status, path).toBe(401);
    expect((await request(ctx.app).put('/api/boosters/confusables').send({})).status).toBe(401);
  });

  it('answers 404 for a deck of somebody else, a deleted one and an unknown one', async () => {
    const [a, b] = [await ctx.createUser(), await ctx.createUser()];
    const foreign = await deckOf(b);
    await noun(b, foreign, 'das', 'Brot');
    // Also when the deck is shared read-only: practice is about the user's own words.
    await b.agent.post(`/api/decks/${foreign}/shares`).send({ email: a.email }).expect(201);
    const deleted = await deckOf(a);
    await a.agent.delete(`/api/decks/${deleted}`);
    for (const path of ['article-quiz', 'listening'])
      for (const id of [foreign, deleted, randomUUID()])
        expect((await a.agent.get(`/api/boosters/${path}?deckId=${id}`)).status, path).toBe(404);
    expect((await a.agent.get('/api/boosters/article-quiz?deckId=x')).status).toBe(400);
    expect((await a.agent.get('/api/boosters/article-quiz?limit=51')).status).toBe(400);
  });
});

describe('GET /boosters/article-quiz', () => {
  it('asks only own, live nouns with a certain article', async () => {
    const [u, other] = [await ctx.createUser(), await ctx.createUser()];
    const [d, d2, gone] = [await deckOf(u), await deckOf(u), await deckOf(u)];
    await noun(other, await deckOf(other), 'die', 'Fremdheit');
    await noun(u, d, 'der', 'Tisch');
    await noun(u, d2, 'die', 'Lampe');
    await noun(u, gone, 'das', 'Weg');
    await u.agent.delete(`/api/decks/${gone}`);
    const deleted = await noun(u, d, 'das', 'Altes');
    await u.agent.delete(`/api/notes/${deleted.id}`);
    await add(u, d, { german: 'gehen', wordType: 'verb' });
    const ai = await add(u, d, {
      german: 'Quarkzz',
      article: 'die',
      wordType: 'noun',
      fieldMeta: { article: { source: 'ai', confidence: 0.5, warnings: ['x'], reference: null } },
    });
    const none = await noun(u, d, 'der', 'Ohnezz');
    await ctx.db.update(note).set({ article: null }).where(eq(note.id, none.id));

    const all = await quiz(u);
    expect(all.items.map((i) => i.german).sort()).toEqual(['Lampe', 'Tisch']);
    expect(all.available).toBe(2);
    expect(all.leftOut.count).toBe(2);
    expect(all.leftOut.items).toEqual(
      expect.arrayContaining([
        { noteId: ai.id, german: 'Quarkzz', reason: 'ai-only' },
        { noteId: none.id, german: 'Ohnezz', reason: 'no-article' },
      ]),
    );
    expect((await quiz(u, `?deckId=${d2}`)).items.map((i) => i.german)).toEqual(['Lampe']);
    expect((await quiz(u, '?deckId=&limit=1')).items).toHaveLength(1);
  });

  it('checks the article against the dictionary and explains words with two genders', async () => {
    const u = await ctx.createUser();
    const d = await deckOf(u);
    const entry = (lemma: string, article: 'der' | 'die' | 'das' | null, gloss: string) => ({
      lemma,
      lemmaNormalised: lemma.toLowerCase(),
      pos: 'noun',
      article,
      senses: [{ glosses: [gloss], tags: [] }],
      source: 'en-wiktionary',
    });
    await ctx.db
      .insert(dictionaryEntry)
      .values([
        entry('Seezz', 'der', 'lake'),
        entry('Seezz', 'die', 'sea'),
        entry('Haus', 'das', 'house'),
        entry('Joghurt', null, 'yogurt'),
        entry('Teil', 'der', 'part'),
        entry('Teil', 'das', 'part'),
      ]);
    await noun(u, d, 'der', 'Seezz', 'lake (der Seezz)');
    await noun(u, d, 'der', 'Haus', 'house');
    await noun(u, d, 'der', 'Joghurt', 'yogurt');
    await noun(u, d, 'der', 'Teil', 'part');
    const res = await quiz(u);
    const by = Object.fromEntries(res.items.map((i) => [i.german, i]));
    expect(Object.keys(by).sort()).toEqual(['Seezz', 'Teil']);
    expect(by.Seezz).toMatchObject({
      english: 'lake',
      accepted: ['der'],
      homonyms: [{ article: 'die', english: 'sea' }],
    });
    expect(by.Teil!.accepted.sort()).toEqual(['das', 'der']);
    expect(Object.fromEntries(res.leftOut.items.map((i) => [i.german, i.reason]))).toEqual({
      Haus: 'dictionary-disagrees',
      Joghurt: 'several-articles',
    });
  });

  it('brings weak nouns first; another user’s results do not count', async () => {
    const [u, other] = [await ctx.createUser(), await ctx.createUser()];
    const d = await deckOf(u);
    const notes = [];
    for (let i = 0; i < 12; i++)
      notes.push(await noun(u, d, 'der', `Nomen${String.fromCharCode(97 + i)}`));
    for (const n of notes) for (let k = 0; k < 2; k++) await answer(u, n.id, 'article-quiz', true);
    const weak = notes.slice(4, 7);
    for (const n of weak) await answer(u, n.id, 'article-quiz', false, 'die');
    // Listening answers say nothing about the article.
    await answer(u, notes[0]!.id, 'listening', false);
    const o = await noun(other, await deckOf(other), 'das', 'Wort');
    await answer(other, o.id, 'article-quiz', false, 'der');
    for (let i = 0; i < 5; i++) {
      const ids = (await quiz(u, '?limit=4')).items.map((x) => x.noteId);
      expect(ids).toEqual(expect.arrayContaining(weak.map((n) => n.id)));
    }
  });

  it('sends the picture, with its credit in a separate field', async () => {
    const u = await ctx.createUser();
    const n = await noun(u, await deckOf(u), 'das', 'Bild');
    const [image] = await ctx.db
      .insert(mediaAsset)
      .values({
        type: 'image',
        provider: 'openverse',
        licence: 'CC BY 4.0',
        author: 'Ann',
        originalUrl: 'https://example.org/i.jpg',
        altText: 'das Bild',
      })
      .returning();
    await ctx.db.update(note).set({ imageAssetId: image!.id }).where(eq(note.id, n.id));
    const [item] = (await quiz(u)).items;
    expect(item).toMatchObject({
      imageUrl: 'https://example.org/i.jpg',
      imageAttribution: 'Ann, CC BY 4.0',
    });
    expect(JSON.stringify(item)).not.toContain('das Bild');
  });
});

describe('GET /boosters/gender-mastery', () => {
  it('starts without data and shows a share only from the stated minimum', async () => {
    const u = await ctx.createUser();
    const empty = await mastery(u);
    expect(empty.overall).toEqual({ answers: 0, correct: 0, accuracy: null });
    expect(empty.minimum).toEqual({ overall: 20, perArticle: 10 });

    const d = await deckOf(u);
    const tisch = await noun(u, d, 'der', 'Tisch');
    const lampe = await noun(u, d, 'die', 'Lampe');
    const buch = await noun(u, d, 'das', 'Buch');
    for (let i = 0; i < 9; i++) await answer(u, tisch.id, 'article-quiz', i !== 0, 'x', i);
    for (let i = 0; i < 10; i++) await answer(u, lampe.id, 'article-quiz', i >= 4, 'x', i);
    await answer(u, lampe.id, 'typing', false, 'Lampen'); // another exercise
    let m = await mastery(u);
    expect(m.articles).toEqual([
      { article: 'der', answers: 9, correct: 8, accuracy: null },
      { article: 'die', answers: 10, correct: 6, accuracy: 0.6 },
      { article: 'das', answers: 0, correct: 0, accuracy: null },
    ]);
    expect(m.overall).toEqual({ answers: 19, correct: 14, accuracy: null });
    await answer(u, buch.id, 'article-quiz', true);
    m = await mastery(u);
    expect(m.overall).toEqual({ answers: 20, correct: 15, accuracy: 0.75 });
    expect(m.oftenWrong.map((w) => [w.german, w.wrong, w.answers])).toEqual([
      ['Lampe', 4, 10],
      ['Tisch', 1, 9],
    ]);

    // Three right in a row: no problem word any more. Deleted: counted, not listed.
    for (let i = 0; i < 3; i++) await answer(u, tisch.id, 'article-quiz', true);
    await u.agent.delete(`/api/notes/${lampe.id}`);
    m = await mastery(u);
    expect(m.oftenWrong).toEqual([]);
    expect(m.overall.answers).toBe(23);
  });

  it('never contains another user’s answers', async () => {
    const [a, b] = [await ctx.createUser(), await ctx.createUser()];
    const n = await noun(b, await deckOf(b), 'der', 'Geheimnis');
    await answer(b, n.id, 'article-quiz', false, 'das');
    const m = await mastery(a);
    expect(m.overall.answers).toBe(0);
    expect(m.oftenWrong).toEqual([]);
    expect((await mastery(b)).oftenWrong).toHaveLength(1);
  });
});

it('a result stored for another user never counts, even if it names my word', async () => {
  const [a, b] = [await ctx.createUser(), await ctx.createUser()];
  const d = await deckOf(a);
  const x = await noun(a, d, 'der', 'Garten');
  await noun(a, d, 'das', 'Fenster');
  // The API refuses this; the queries must not rely on it.
  await ctx.db.insert(boosterResult).values(
    ['article-quiz', 'typing'].map((kind) => ({
      userId: b.id,
      kind,
      noteId: x.id,
      correct: false,
      payload: { answer: 'Fenster' },
    })),
  );
  expect((await mastery(a)).overall.answers).toBe(0);
  expect((await confusables(a)).pairs).toEqual([]);
});

describe('GET /boosters/listening', () => {
  const recording = async (values: Partial<typeof mediaAsset.$inferInsert> = {}) =>
    (
      await ctx.db
        .insert(mediaAsset)
        .values({
          type: 'audio',
          provider: 'tatoeba',
          licence: 'CC BY-NC 4.0',
          licenceUrl: 'https://example.org/licence',
          author: 'Speaker',
          attribution: 'Audio by Speaker',
          storedPath: `audio/${randomUUID()}.mp3`,
          ncLicence: true,
          ...values,
        })
        .returning()
    )[0]!;
  const withExamples = (u: User, deckId: string, word: string, sentences: string[]) =>
    add(u, deckId, {
      german: word,
      article: 'das',
      wordType: 'noun',
      examples: sentences.map((german) => ({ german, english: `EN ${german}` })),
    });
  const attach = (n: { examples: { id: string }[] }, i: number, assetId: string) =>
    ctx.db
      .update(noteExample)
      .set({ audioAssetId: assetId })
      .where(eq(noteExample.id, n.examples[i]!.id));

  it('offers only sentences with a recording of exactly that sentence', async () => {
    const u = await ctx.createUser();
    const d = await deckOf(u);
    const s = [
      'Das Brot ist frisch.',
      'Ich esse Brot.',
      'Brot ist teuer.',
      'Wir haben Brot.',
      'Kein Ton.',
    ];
    const n = await withExamples(u, d, 'Brot', s);
    await attach(n, 0, (await recording({ exactText: s[0] })).id);
    await attach(n, 1, (await recording({ exactText: 'Ich esse kein Brot.' })).id);
    await attach(n, 2, (await recording({ exactText: s[2], storedPath: null })).id);
    await attach(n, 3, (await recording({ exactText: s[3], aiGenerated: true })).id);
    // A recording of the word alone is never offered for a sentence.
    await ctx.db
      .update(note)
      .set({ audioAssetId: (await recording({ exactText: 'Brot' })).id })
      .where(eq(note.id, n.id));
    const res = await listening(u, `?deckId=${d}`);
    expect(res.items.map((i) => i.german)).toEqual([s[0]]);
    expect(res.items[0]).toMatchObject({
      word: 'das Brot',
      english: `EN ${s[0]}`,
      recording: {
        author: 'Speaker',
        licence: 'CC BY-NC 4.0',
        licenceUrl: 'https://example.org/licence',
        attribution: 'Audio by Speaker',
        ncLicence: true,
      },
    });
    expect(res).toMatchObject({ sentences: 5, withRecording: 1 });
    expect(res.missing).toEqual([{ noteId: n.id, word: 'das Brot', recordingKnown: false }]);
  });

  it('says where a recording is known when there is nothing to practise', async () => {
    const u = await ctx.createUser();
    const d = await deckOf(u);
    expect(await listening(u)).toEqual({ items: [], sentences: 0, withRecording: 0, missing: [] });
    await withExamples(u, d, 'Auto', ['Das Auto ist rot.']);
    await ctx.db.insert(tatoebaSentence).values([
      { id: 88001, text: 'Das Haus ist alt.', wordCount: 4 },
      { id: 88002, text: 'Das Dach ist neu.', wordCount: 4 },
    ]);
    await ctx.db.insert(tatoebaAudio).values([
      { id: 88101, sentenceId: 88001, author: 'S', licence: 'CC BY 4.0' },
      { id: 88102, sentenceId: 88002, author: 'S', licence: '' },
    ]);
    for (const [german, id, text] of [
      ['Dach', '88002', 'Das Dach ist neu.'],
      ['Haus', '88001', 'Das Haus ist alt.'],
    ] as const)
      await add(u, d, {
        german,
        article: 'das',
        wordType: 'noun',
        examples: [{ german: text, english: 'x', source: 'tatoeba', sourceId: id }],
      });
    const res = await listening(u);
    expect(res.items).toEqual([]);
    expect(res.sentences).toBe(3);
    expect(res.missing[0]).toMatchObject({ word: 'das Haus', recordingKnown: true });
    expect(res.missing.filter((m) => m.recordingKnown)).toHaveLength(1);
  });

  it('never contains another user’s sentences', async () => {
    const [a, b] = [await ctx.createUser(), await ctx.createUser()];
    const d = await deckOf(b);
    const n = await withExamples(b, d, 'Geheimnis', ['Das ist geheim.']);
    await attach(n, 0, (await recording({ exactText: 'Das ist geheim.' })).id);
    await b.agent.post(`/api/decks/${d}/shares`).send({ email: a.email }).expect(201);
    expect(await listening(a)).toEqual({ items: [], sentences: 0, withRecording: 0, missing: [] });
    expect((await listening(b)).items).toHaveLength(1);
  });
});

describe('/boosters/confusables', () => {
  const verb = (u: User, d: string, german: string, english = german) =>
    add(u, d, { german, english, wordType: 'verb', infinitive: german });
  const words = (p: { a: { german: string }; b: { german: string } }) =>
    [p.a.german, p.b.german].sort();

  it('shows words typed for each other first, then similar ones, with examples', async () => {
    const u = await ctx.createUser();
    const d = await deckOf(u);
    const lernen = await add(u, d, {
      german: 'lernen',
      english: 'to learn',
      wordType: 'verb',
      infinitive: 'lernen',
      examples: [1, 2, 3].map((i) => ({ german: `Satz ${i} lernen`, english: `S${i}` })),
    });
    const lehren = await verb(u, d, 'lehren', 'to teach');
    await verb(u, d, 'kaufen');
    await verb(u, d, 'laufen');
    await answer(u, lernen.id, 'typing', false, 'Lehren');
    await answer(u, lernen.id, 'typing', false, 'lehren');
    await answer(u, lernen.id, 'article-quiz', false, 'kaufen'); // ignored
    await answer(u, lernen.id, 'confusables', false, 'laufen'); // ignored
    await answer(u, lernen.id, 'typing', true, 'lernen');
    const res = await confusables(u);
    expect(res.pairs.map(words)).toEqual([
      ['lehren', 'lernen'],
      ['kaufen', 'laufen'],
    ]);
    const mixed = res.pairs[0]!.reasons.find((r) => r.type === 'mixed-up');
    expect(mixed).toMatchObject({ askedNoteId: lernen.id, answeredNoteId: lehren.id, times: 2 });
    const l = [res.pairs[0]!.a, res.pairs[0]!.b].find((w) => w.noteId === lernen.id)!;
    expect(l.examples.map((e) => e.german)).toEqual(['Satz 1 lernen', 'Satz 2 lernen']);
    expect(await confusables(u, '?limit=1')).toMatchObject({ total: 2, pairs: [{}] });
  });

  it('prefers words with lapses', async () => {
    const u = await ctx.createUser();
    const d = await deckOf(u);
    for (const w of ['kaufen', 'laufen']) await verb(u, d, w);
    const n = await verb(u, d, 'melden');
    await verb(u, d, 'gelden');
    await ctx.db.update(card).set({ lapses: 5 }).where(eq(card.noteId, n.id));
    const [first] = (await confusables(u)).pairs;
    expect(words(first!)).toEqual(['gelden', 'melden']);
    expect([first!.a.lapses, first!.b.lapses].sort()).toEqual([0, 5]);
  });

  it('keeps a contrast note, dismisses and restores', async () => {
    const u = await ctx.createUser();
    const d = await deckOf(u);
    const x = await verb(u, d, 'lernen');
    const y = await verb(u, d, 'lehren');
    const z = await verb(u, d, 'sitzen');
    const put = (a: string, b: string, contrastNote: string | null, dismissed = false) =>
      u.agent
        .put('/api/boosters/confusables')
        .send({ noteAId: a, noteBId: b, contrastNote, dismissed });
    // Both orders are the same pair.
    expect((await put(x.id, y.id, ' teacher teaches ')).status).toBe(200);
    expect((await put(y.id, x.id, 'lehren = teach')).status).toBe(200);
    const rows = await ctx.db.select().from(confusablePair).where(eq(confusablePair.userId, u.id));
    expect(rows).toHaveLength(1);
    let res = await confusables(u);
    expect(res.pairs.map((p) => p.contrastNote)).toEqual(['lehren = teach']);

    await put(x.id, y.id, 'lehren = teach', true);
    res = await confusables(u);
    expect(res).toMatchObject({ pairs: [], total: 0 });
    expect(res.dismissed[0]).toMatchObject({
      contrastNote: 'lehren = teach',
      reasons: [{ type: 'similar', distance: 2 }],
    });
    await put(x.id, y.id, null, false);
    res = await confusables(u);
    expect([res.pairs.length, res.dismissed.length, res.pairs[0]!.contrastNote]).toEqual([
      1,
      0,
      null,
    ]);
    expect(
      await ctx.db.select().from(confusablePair).where(eq(confusablePair.userId, u.id)),
    ).toEqual([]);

    // A pair with an own note stays even though nothing detects it.
    await put(x.id, z.id, 'mine');
    res = await confusables(u);
    expect(res.pairs.find((p) => p.contrastNote === 'mine')!.reasons).toEqual([{ type: 'saved' }]);
    await u.agent.delete(`/api/notes/${z.id}`);
    expect((await confusables(u)).pairs).toHaveLength(1);
    expect((await put(x.id, z.id, 'mine')).status).toBe(404);
    expect((await put(x.id, x.id, 'same')).status).toBe(400);
    expect((await put(x.id, y.id, 'x'.repeat(1001))).status).toBe(400);
  });

  it('refuses foreign notes with 404 and never shows another user’s words or notes', async () => {
    const [a, b] = [await ctx.createUser(), await ctx.createUser()];
    const [da, db] = [await deckOf(a), await deckOf(b)];
    const own = await verb(a, da, 'lernen');
    const foreign = await verb(b, db, 'lehren');
    const foreign2 = await verb(b, db, 'leeren');
    for (const [x, y] of [
      [own.id, foreign.id],
      [foreign.id, own.id],
      [foreign.id, foreign2.id],
      [own.id, randomUUID()],
    ])
      expect(
        (
          await a.agent
            .put('/api/boosters/confusables')
            .send({ noteAId: x, noteBId: y, contrastNote: 'x', dismissed: false })
        ).status,
      ).toBe(404);
    expect(
      await ctx.db
        .select({ n: sql`1` })
        .from(confusablePair)
        .where(eq(confusablePair.userId, a.id)),
    ).toEqual([]);
    await answer(a, own.id, 'typing', false, 'lehren');
    expect(await confusables(a)).toEqual({ pairs: [], total: 0, dismissed: [] });
    // Even a stored row that names a foreign note shows nothing.
    const [noteAId, noteBId] = [own.id, foreign.id].sort() as [string, string];
    await ctx.db
      .insert(confusablePair)
      .values({ userId: a.id, noteAId, noteBId, contrastNote: 'leak', dismissed: true });
    expect(await confusables(a)).toEqual({ pairs: [], total: 0, dismissed: [] });
    expect((await confusables(b)).pairs[0]!.contrastNote).toBeNull();
  });

  it('answers quickly with 5,000 notes', async () => {
    const u = await ctx.createUser();
    const d = await deckOf(u);
    const syllables = 'ba be bi bo bu da de di do du ka ke ki ko ku la le li lo lu'.split(' ');
    const name = (i: number) =>
      syllables[i % 20]! +
      syllables[Math.floor(i / 20) % 20]! +
      syllables[Math.floor(i / 400) % 20]! +
      'nen';
    await ctx.db.insert(note).values(
      Array.from({ length: 5000 }, (_, i) => ({
        ownerId: u.id,
        deckId: d,
        german: name(i),
        english: `word ${i}`,
        wordType: 'verb' as const,
        lemmaNormalised: name(i),
      })),
    );
    const start = performance.now();
    const res = await confusables(u);
    const ms = performance.now() - start;
    expect(res.pairs).toHaveLength(30);
    expect(ms).toBeLessThan(5000);
  });
});
