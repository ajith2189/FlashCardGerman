import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { sql } from 'drizzle-orm';
import { wordFamilySchema } from '@gvs/shared';
import type { WordFamily } from '@gvs/shared';
import {
  familyCandidates,
  umlaut,
  verbStem,
} from '../../../src/modules/boosters/reader/families.js';
import { importKaikki } from '../../../src/modules/lexicon/kaikki.js';
import { createTestContext } from '../../helpers.js';
import { DICTIONARY, GERMAN_EDITION } from './dictionary.js';

const t = createTestContext();
type User = Awaited<ReturnType<typeof t.createUser>>;
let user: User;

beforeAll(async () => {
  await t.db.execute(sql`truncate dictionary_entry, word_frequency cascade`);
  await importKaikki(t.db, { edition: 'en', source: DICTIONARY });
  await importKaikki(t.db, { edition: 'de', source: GERMAN_EDITION });
  user = await t.createUser();
});
afterAll(() => t.close());

const family = async (query: Record<string, string>, u = user): Promise<WordFamily> => {
  const res = await u.agent.get('/api/boosters/families').query(query);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return wordFamilySchema.parse(res.body);
};
const show = (f: WordFamily) =>
  f.splits.map((s) => s.map((p) => p.lemma + (p.linking && `(${p.linking})`)).join(' + '));
const lemmas = (f: WordFamily) => f.related.map((r) => r.lemma);

async function addNote(u: User, body: Record<string, unknown>) {
  const deck = await u.agent.post('/api/decks').send({ name: `D ${Math.random()}` });
  const res = await u.agent.post('/api/notes').send({ deckId: deck.body.id, ...body });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

describe('compounds', () => {
  it.each([
    ['Krankenhaus', ['krank(en) + Haus']],
    ['Häusermeer', ['Haus + Meer']],
    ['Schulhaus', ['Schule + Haus']],
    ['Arbeitszimmer', ['Arbeit(s) + Zimmer']],
    ['Wohnzimmer', ['wohnen + Zimmer']],
    ['Haustürklinke', ['Haus + Tür + Klinke']],
  ])('%s', async (word, expected) => expect(show(await family({ lemma: word }))).toEqual(expected));

  it('shows no split when the article of the last part does not fit, or a part is no word', async () => {
    // Freund + der Schaft would make "der Freundschaft"; "der Tuch" does not fit "das Handtuch".
    expect((await family({ lemma: 'Freundschaft' })).splits).toEqual([]);
    expect((await family({ lemma: 'Handtuch' })).splits).toEqual([]);
    expect((await family({ lemma: 'Kleinod' })).splits).toEqual([]);
  });

  it('gives each part the article of its own entry', async () => {
    const [split] = (await family({ lemma: 'Krankenhaus' })).splits;
    expect(split).toMatchObject([
      { lemma: 'krank', article: null, wordType: 'adjective', written: 'krank', linking: 'en' },
      { lemma: 'Haus', article: 'das', gloss: 'house', written: 'haus', linking: '' },
    ]);
  });
});

describe('related words', () => {
  it('finds prefix verbs and nouns, and says when only the spelling suggests it', async () => {
    const f = await family({ lemma: 'fahren' });
    expect(lemmas(f).sort()).toEqual(['Fahrer', 'Fahrt', 'abfahren', 'erfahren'].sort());
    const by = Object.fromEntries(f.related.map((r) => [r.lemma, r]));
    expect(by.Fahrer).toMatchObject({ article: 'der', evidence: 'dictionary' }); // "agent noun of fahren"
    expect(by.abfahren).toMatchObject({ evidence: 'dictionary', reason: 'ab- + fahren' });
    expect(by.Fahrt).toMatchObject({ article: 'die', evidence: 'pattern' });
    expect(by.erfahren).toMatchObject({ evidence: 'pattern' });
  });

  it('works in the other direction and uses the stem of strong verbs', async () => {
    expect(lemmas(await family({ lemma: 'Fahrer' }))).toContain('fahren');
    expect(lemmas(await family({ lemma: 'abfahren' }))).toContain('fahren');
    const sprache = (await family({ lemma: 'sprechen' })).related;
    expect(sprache).toMatchObject([{ lemma: 'Sprache', reason: 'from the form sprach + -e' }]);
  });

  it('never invents: only dictionary words, with a missing article left empty', async () => {
    const f = await family({ lemma: 'gehen' });
    expect(f.related).toEqual([]);
    const none = await family({ lemma: 'Quarkx' });
    expect(none).toMatchObject({ inDictionary: false, dictionaryAvailable: true, related: [] });
  });

  it('shows whether a word is in the user’s own decks', async () => {
    const [a, b] = [await t.createUser(), await t.createUser()];
    const id = await addNote(a, {
      german: 'Fahrt',
      english: 'x',
      wordType: 'noun',
      article: 'die',
    });
    const of = async (u: User) =>
      (await family({ lemma: 'fahren' }, u)).related.find((r) => r.lemma === 'Fahrt')!.noteId;
    expect(await of(a)).toBe(id);
    expect(await of(b)).toBeNull();
  });
});

describe('GET /boosters/families', () => {
  it('takes a note of the user; another user’s note is 404', async () => {
    const [a, b] = [await t.createUser(), await t.createUser()];
    const id = await addNote(a, {
      german: 'fahren',
      english: 'to drive',
      wordType: 'verb',
      infinitive: 'fahren',
    });
    expect(lemmas(await family({ noteId: id }, a))).toContain('Fahrt');
    const get = (u: User, q: object) => u.agent.get('/api/boosters/families').query(q);
    expect((await get(b, { noteId: id })).status).toBe(404);
    await a.agent.delete(`/api/notes/${id}`);
    expect((await get(a, { noteId: id })).status).toBe(404);
  });

  it('a sentence has no word family; a noun is not mixed with the verb of the same spelling', async () => {
    const s = await addNote(user, { german: 'Ich fahre.', english: 'I go.', wordType: 'sentence' });
    expect(await family({ noteId: s })).toMatchObject({ related: [], splits: [] });
    const band = await addNote(user, {
      german: 'Band',
      english: 'x',
      wordType: 'noun',
      article: 'das',
    });
    expect(await family({ noteId: band })).toMatchObject({ article: 'das', inDictionary: true });
  });

  it('takes one exact entry', async () => {
    const { rows } = await t.db.execute<{ id: string }>(
      sql`select id from dictionary_entry where lemma = 'Band' and article = 'der'`,
    );
    expect(await family({ entryId: rows[0]!.id })).toMatchObject({ lemma: 'Band', article: 'der' });
    expect((await family({ lemma: 'Band' })).article).toBeNull();
  });

  it('checks the session and the query', async () => {
    expect((await request(t.app).get('/api/boosters/families?lemma=Haus')).status).toBe(401);
    for (const q of [{}, { noteId: 'x' }, { lemma: '' }, { lemma: 'Haus', noteId: randomId() }])
      expect((await user.agent.get('/api/boosters/families').query(q)).status).toBe(400);
    expect(
      (await user.agent.get('/api/boosters/families').query({ entryId: randomId() })).status,
    ).toBe(404);
  });
});

const randomId = () => '00000000-0000-4000-8000-000000000000';

it('candidate rules (pure)', () => {
  expect([umlaut('fahr'), umlaut('haus'), umlaut('ruf'), umlaut('schön')]).toEqual([
    'fähr',
    'häus',
    'rüf',
    null,
  ]);
  expect([verbStem('fahren'), verbStem('wandern'), verbStem('tun'), verbStem('Haus')]).toEqual([
    'fahr',
    'wander',
    'tu',
    null,
  ]);
  const count = familyCandidates('unterschreiben', 'verb').length;
  expect(count).toBeGreaterThan(100);
  expect(count).toBeLessThan(5000);
});
