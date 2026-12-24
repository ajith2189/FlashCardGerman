import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { fileURLToPath } from 'node:url';
import { importKaikki } from '../../src/modules/lexicon/kaikki.js';
import { openLines } from '../../src/modules/lexicon/lines.js';
import { createLexiconService, levenshtein } from '../../src/modules/lexicon/service.js';
import { importTatoeba } from '../../src/modules/lexicon/tatoeba.js';
import { makeApp } from './app.js';

const fx = (name: string) => fileURLToPath(new URL(`../fixtures/lexicon/${name}`, import.meta.url));
const dataDir = fileURLToPath(new URL('../fixtures/lexicon/', import.meta.url));
const t = makeApp();
const service = createLexiconService(t.db);

beforeAll(async () => {
  await t.db.execute(sql`truncate dictionary_entry, tatoeba_sentence, word_frequency cascade`);
  await importKaikki(t.db, { edition: 'en', source: openLines(fx('kaikki-en.jsonl')) });
  await importKaikki(t.db, { edition: 'de', source: openLines(fx('kaikki-de.jsonl')) });
  await importTatoeba(t.db, {
    links: openLines(fx('deu-eng_links.tsv')),
    sentences: openLines(fx('deu_sentences_detailed.tsv')),
    english: openLines(fx('eng_sentences_detailed.tsv')),
    audio: openLines(fx('deu_sentences_with_audio.tsv')),
  });
});
afterAll(() => t.close());

describe('lookup', () => {
  it('finds the exact lemma in both editions with article, plural, genitive and sources', async () => {
    const r = await service.lookup('Brot');
    expect(r.entries.map((e) => e.source.edition)).toEqual(['en-wiktionary', 'de-wiktionary']);
    const en = r.entries[0]!;
    expect(en).toMatchObject({
      lemma: 'Brot',
      pos: 'noun',
      article: 'das',
      plurals: ['Brote'],
      genitive: ['Brotes', 'Brots'],
      infinitive: null,
      glossesEn: ['bread', 'sandwich'],
      match: { type: 'lemma' },
    });
    expect(en.source.url).toBe('https://en.wiktionary.org/wiki/Brot');
    expect(en.source.licence).toBe('CC BY-SA 4.0');
    expect(en.source.entryId).toBe(en.id);
    expect(r.entries[1]!.glossesEn).toEqual(['bread', 'loaf']);
    expect(r.entries[1]!.glossesDe[0]).toBe('Nahrungsmittel aus Mehl');
  });

  it('accepts an article-prefixed input and never corrects or invents the article', async () => {
    const ok = await service.lookup('das Brot');
    expect(ok.inputArticle).toBe('das');
    expect(ok.entries[0]!.articleMatchesInput).toBe(true);
    const wrong = await service.lookup('der Brot');
    expect(wrong.entries[0]!.article).toBe('das');
    expect(wrong.entries[0]!.articleMatchesInput).toBe(false);
  });

  it('puts the reading first that was typed: capitals, article, and words before surnames', async () => {
    const line = (word: string, pos: string, gloss: string, tags: string[] = []) =>
      JSON.stringify({ word, pos, lang_code: 'de', tags, senses: [{ glosses: [gloss] }] });
    await importKaikki(t.db, {
      edition: 'de',
      source: [
        line('Testsee', 'name', 'Familienname'),
        line('Testsee', 'noun', 'Gewässer', ['masculine']),
        line('Testsee', 'noun', 'Meer', ['feminine']),
        line('testgehen', 'verb', 'sich bewegen'),
        line('Testgehen', 'noun', 'Fortbewegung', ['neuter']),
      ],
    });
    const first = async (q: string) => (await service.lookup(q)).entries[0]!;
    expect((await first('testgehen')).pos).toBe('verb');
    expect((await first('Testgehen')).pos).toBe('noun');
    expect((await first('das testgehen')).pos).toBe('noun');
    expect((await first('Testsee')).pos).toBe('noun');
    expect((await first('der Testsee')).article).toBe('der');
    expect((await first('die Testsee')).article).toBe('die');
  });

  it('example sentences of a noun belong to this noun, not to its homonyms', async () => {
    const noun = (word: string, tag: string, plural: string) =>
      JSON.stringify({
        word,
        pos: 'noun',
        lang_code: 'de',
        tags: [tag],
        forms: [{ form: plural, tags: ['nominative', 'plural'] }],
        senses: [{ glosses: ['x'] }],
      });
    await importKaikki(t.db, {
      edition: 'de',
      source: [
        noun('Tband', 'masculine', 'Tbände'),
        noun('Tband', 'feminine', 'Tbands'),
        JSON.stringify({
          word: 'Tbände',
          pos: 'noun',
          lang_code: 'de',
          senses: [{ glosses: ['x'], form_of: [{ word: 'Tband' }] }],
        }),
        noun('Tlaufen', 'neuter', 'Tlaufens'),
        '{"word":"tlaufen","pos":"verb","lang_code":"de","senses":[{"glosses":["x"]}]}',
      ],
    });
    await t.db.execute(sql`
      insert into tatoeba_sentence (id, text, word_count) values
        (990001, 'Das spricht Tbände.', 3), (990002, 'Die Tbands spielen.', 3),
        (990003, 'Tlaufen wir?', 2), (990004, 'Das Tlaufen ist gesund.', 4)`);
    await t.db.execute(sql`
      insert into tatoeba_translation (id, sentence_id, text)
      select id + 1000, id, 'x' from tatoeba_sentence where id > 990000`);
    const examples = async (q: string) => {
      const [e] = (await service.lookup(q)).entries;
      const r = await service.sentences({ lemma: e!.lemma, entryIds: [e!.source.entryId] });
      return r.items.map((i) => i.german);
    };
    expect(await examples('die Tband')).toEqual(['Die Tbands spielen.']);
    expect(await examples('der Tband')).toEqual(['Das spricht Tbände.']);
    expect(await examples('das Tlaufen')).toEqual(['Das Tlaufen ist gesund.']);
  });

  it('resolves an inflected form to its lemma (ging, gingen, Brote)', async () => {
    for (const q of ['ging', 'gingen', 'geht']) {
      const r = await service.lookup(q);
      expect(
        r.entries.map((e) => e.lemma),
        q,
      ).toEqual(['gehen']);
      expect(r.entries[0]!.match.type).toBe('form');
    }
    const brote = await service.lookup('Brote');
    expect(brote.entries.map((e) => e.lemma)).toContain('Brot');
  });

  it('returns verb facts as stored and marks absent ones as missing', async () => {
    const [gehen] = (await service.lookup('gehen')).entries;
    expect(gehen).toMatchObject({
      infinitive: 'gehen',
      auxiliary: 'sein',
      principalParts: { preterite: ['ging'], participle2: ['gegangen'], present3sg: ['geht'] },
      separable: null,
      missing: [],
    });
    // "essen" (verb) and "Essen" (noun) are separate entries with their own facts.
    const essen = (await service.lookup('essen')).entries;
    expect(essen.map((e) => `${e.pos}:${e.article}`).sort()).toEqual(['noun:das', 'verb:null']);
  });

  it('keeps missing data null and reports it', async () => {
    const [joghurt] = (await service.lookup('Joghurt')).entries;
    expect(joghurt!.article).toBeNull();
    expect(joghurt!.plurals).toEqual([]);
    expect(joghurt!.missing).toEqual(expect.arrayContaining(['article', 'plural']));
    const [leute] = (await service.lookup('Leute')).entries;
    expect(leute!.article).toBeNull();
    expect(leute!.missing).toContain('article');
    const bands = (await service.lookup('Band')).entries;
    expect(bands.map((b) => b.article).sort()).toEqual(['das', 'der', 'die']);
  });

  it('falls back to fuzzy matching and labels it; unknown words return nothing', async () => {
    const r = await service.lookup('Brott');
    expect(r.entries[0]!.lemma).toBe('Brot');
    expect(r.entries[0]!.match.type).toBe('fuzzy');
    expect(r.entries[0]!.article).toBe('das'); // from the data, even for a fuzzy hit
    expect((await service.lookup('qqqqqqq')).entries).toEqual([]);
    expect((await service.lookup('das')).entries).toEqual([]);
  });

  it('uses pg_trgm when the extension is installed', async () => {
    await t.db.execute(sql`create extension if not exists pg_trgm`);
    const fresh = createLexiconService(t.db);
    const r = await fresh.lookup('Fahrrd');
    expect(r.entries[0]).toMatchObject({ lemma: 'Fahrrad', match: { type: 'fuzzy' } });
    expect(r.entries[0]!.match.similarity).toBeGreaterThan(0.3);
    await t.db.execute(sql`drop extension pg_trgm`);
  });

  it('computes a bounded edit distance', () => {
    expect(levenshtein('brot', 'brott', 2)).toBe(1);
    expect(levenshtein('brot', 'xxxxxxx', 2)).toBeGreaterThan(2);
  });
});

describe('sentence search', () => {
  it('finds whole words and inflected forms only, ranked short first, with translations and licence', async () => {
    const r = await service.sentences({ lemma: 'Brot' });
    // 6 ("Brotmesser") is not a whole-word match; 3 matches through the plural "Brote".
    expect(r.items.map((i) => i.sentenceId)).toEqual([8, 2, 1, 7, 3]);
    const two = r.items.find((i) => i.sentenceId === 2)!;
    expect(two).toMatchObject({
      german: 'Das Brot ist frisch.',
      english: 'The bread is fresh.',
      author: 'bob',
      licence: 'CC BY 2.0 FR',
      sourceUrl: 'https://tatoeba.org/en/sentences/show/2',
      hasAudio: true,
    });
    expect(two.audio[0]).toMatchObject({ licence: 'CC BY 4.0', ncLicence: false, author: 'bob' });
    expect(r.items.find((i) => i.sentenceId === 3)!.matchedForm).toBe('Brote');
    expect(r.items.find((i) => i.sentenceId === 1)!.hasAudio).toBe(false);
  });

  it('matches verb forms (ging -> gehen) and flags NC audio', async () => {
    const r = await service.sentences({ lemma: 'gehen' });
    expect(r.items.map((i) => i.sentenceId)).toEqual([4, 5]);
    expect(r.items[0]!.audio[0]).toMatchObject({ ncLicence: true });
    expect(r.items[1]!.author).toBeNull();
    // An inflected input resolves to the same sentences.
    expect((await service.sentences({ lemma: 'ging' })).items.map((i) => i.sentenceId)).toEqual([
      4, 5,
    ]);
  });

  it('paginates', async () => {
    const p1 = await service.sentences({ lemma: 'Brot', limit: 2, offset: 0 });
    expect(p1.items.map((i) => i.sentenceId)).toEqual([8, 2]);
    expect(p1.nextOffset).toBe(2);
    const p3 = await service.sentences({ lemma: 'Brot', limit: 2, offset: 4 });
    expect(p3.items.map((i) => i.sentenceId)).toEqual([3]);
    expect(p3.nextOffset).toBeNull();
  });

  it('treats LIKE wildcards literally and finds unknown words without a dictionary entry', async () => {
    expect((await service.sentences({ lemma: '%' })).items).toEqual([]);
    expect((await service.sentences({ lemma: 'Br_t' })).items).toEqual([]);
    const r = await service.sentences({ lemma: 'Wetter' });
    expect(r.items.map((i) => i.sentenceId)).toEqual([9]);
  });
});

describe('HTTP', () => {
  it('requires a session, validates input and serves lookup and sentences', async () => {
    const { agent } = await t.createUser();
    const anon = await (await import('supertest')).default(t.app).get('/api/lexicon/lookup?q=Brot');
    expect(anon.status).toBe(401);
    expect((await agent.get('/api/lexicon/lookup')).status).toBe(400);
    expect((await agent.get('/api/lexicon/lookup?q=')).status).toBe(400);
    expect((await agent.get('/api/lexicon/sentences?lemma=Brot&limit=500')).status).toBe(400);
    const res = await agent.get('/api/lexicon/lookup').query({ q: 'das Brot' });
    expect(res.status).toBe(200);
    expect(res.body.entries[0]).toMatchObject({ article: 'das', plurals: ['Brote'] });
    const sent = await agent.get('/api/lexicon/sentences').query({ lemma: 'Brot', limit: 2 });
    expect(sent.status).toBe(200);
    expect(sent.body.items).toHaveLength(2);
    // SQL-looking input is just a string.
    const inj = await agent
      .get('/api/lexicon/lookup')
      .query({ q: "'; drop table dictionary_entry; --" });
    expect(inj.status).toBe(200);
    expect((await agent.get('/api/lexicon/lookup').query({ q: 'Brot' })).body.entries.length).toBe(
      2,
    );
  });
});

describe('admin import job', () => {
  it('is admin only, enqueues one job at a time and reports status', async () => {
    process.env.LEXICON_DATA_DIR = dataDir;
    await t.jobs.register(t.jobDefinitions);
    const member = await t.createUser('member');
    const admin = await t.createUser('admin');
    expect((await member.agent.post('/api/admin/lexicon/import').send({})).status).toBe(403);
    expect((await member.agent.get('/api/admin/lexicon/status')).status).toBe(403);

    const bad = await admin.agent
      .post('/api/admin/lexicon/import')
      .send({ kind: 'kaikki', edition: 'en', file: '../secret.jsonl' });
    expect(bad.status).toBe(400);
    const missing = await admin.agent
      .post('/api/admin/lexicon/import')
      .send({ kind: 'kaikki', edition: 'en', file: 'nope.jsonl' });
    expect(missing.status).toBe(400);
    expect(missing.body.detail).not.toContain(dataDir);

    const body = { kind: 'kaikki', edition: 'en', file: 'kaikki-en.jsonl', revision: 'job-test' };
    const first = await admin.agent.post('/api/admin/lexicon/import').send(body);
    expect(first.status).toBe(202);
    expect((await admin.agent.post('/api/admin/lexicon/import').send(body)).status).toBe(409);
    await t.jobs.drain();
    const status = await admin.agent.get('/api/admin/lexicon/status');
    expect(status.status).toBe(200);
    expect(status.body.lastImport).toMatchObject({ kind: 'kaikki', state: 'succeeded' });
    expect(status.body.lastImport.stats.entries).toBe(12);
    expect(status.body.counts.dictionaryEntriesEn).toBe(12);
    expect(status.body.counts.tatoebaAudio).toBe(3);
    expect(status.body.counts.tatoebaAudioNonCommercial).toBe(1);
  });
});
