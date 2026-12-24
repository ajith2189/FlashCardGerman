import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { fileURLToPath } from 'node:url';
import {
  dictionaryEntry,
  dictionaryForm,
  tatoebaAudio,
  tatoebaSentence,
  tatoebaTranslation,
  wordFrequency,
} from '../../src/db/schema.js';
import {
  importFrequency,
  bandForRank,
  estimatedCefr,
} from '../../src/modules/lexicon/frequency.js';
import { importKaikki, parseKaikkiLine } from '../../src/modules/lexicon/kaikki.js';
import { openLines } from '../../src/modules/lexicon/lines.js';
import { importTatoeba, isNcLicence } from '../../src/modules/lexicon/tatoeba.js';
import { makeApp } from './app.js';

const fx = (name: string) => fileURLToPath(new URL(`../fixtures/lexicon/${name}`, import.meta.url));
const t = makeApp();
const db = t.db;

async function reset() {
  await db.execute(sql`truncate dictionary_entry, tatoeba_sentence, word_frequency cascade`);
}
const entryOf = async (lemma: string, source = 'en-wiktionary') =>
  (await db.select().from(dictionaryEntry).where(eq(dictionaryEntry.lemma, lemma))).filter(
    (e) => e.source === source,
  );

beforeAll(reset);
afterAll(() => t.close());

describe('kaikki parser', () => {
  it('reads article, plural, genitive and principal parts exactly as in the data', () => {
    const line = JSON.stringify({
      word: 'Brot',
      pos: 'noun',
      lang_code: 'de',
      forms: [
        { form: 'Brote', tags: ['plural'] },
        { form: 'Brotes', tags: ['genitive', 'singular'] },
      ],
      senses: [{ glosses: ['bread'], tags: ['neuter'] }],
    });
    const r = parseKaikkiLine(line, 'en');
    expect(r.kind).toBe('entry');
    if (r.kind !== 'entry') return;
    expect(r.entry.article).toBe('das');
    expect(r.entry.plurals).toEqual(['Brote']);
    expect(r.entry.forms.find((f) => f.role === 'genitive')?.form).toBe('Brotes');
  });

  it('keeps a personal form that equals the infinitive (wir gehen), but not the infinitive itself', () => {
    const r = parseKaikkiLine(
      JSON.stringify({
        word: 'gehen',
        pos: 'verb',
        lang_code: 'de',
        forms: [
          { form: 'gehen', tags: ['infinitive'] },
          { form: 'gehen', tags: ['first-person', 'plural', 'present'] },
          { form: 'geht', tags: ['present', 'singular', 'third-person'] },
        ],
        senses: [{ glosses: ['to go'] }],
      }),
      'en',
    );
    expect(r.kind === 'entry' && r.forms.map((f) => [f.form, f.tags])).toEqual([
      ['gehen', ['first-person', 'plural', 'present']],
      ['geht', ['present', 'singular', 'third-person']],
    ]);
  });

  describe('real pages of the German Wiktionary', () => {
    const parse = (word: string, pos: string, forms: [string, string[]][], more: object = {}) => {
      const r = parseKaikkiLine(
        JSON.stringify({
          word,
          pos,
          lang_code: 'de',
          forms: forms.map(([form, tags]) => ({ form, tags })),
          senses: [{ glosses: ['x'], sense_index: '1' }],
          ...more,
        }),
        'de',
      );
      if (r.kind !== 'entry') throw new Error(r.kind);
      return { ...r.entry, table: r.forms.map((f) => f.form) };
    };

    it('counterparts and abbreviations are other words, not forms', () => {
      const schwester = parse('Schwester', 'noun', [
        ['S.', ['abbreviation']],
        ['Bruder', ['masculine']],
        ['Schwesterchen', ['diminutive']],
        ['Schwestern', ['nominative', 'plural']],
      ]);
      expect(schwester.table).toEqual(['Schwestern']);
      expect(parse('Band', 'noun', [['Bde.', ['abbreviation', 'plural']]]).plurals).toEqual([]);
      expect(parse('Band', 'name', [['die Bands', ['nominative', 'plural']]]).plurals).toEqual([
        'Bands',
      ]);
    });

    it('verb tables give bare forms with their person, and no phrases', () => {
      const v = parse('anrufen', 'verb', [
        ['ruft an!', ['imperative', 'plural']],
        ['rufen Sie an!', ['imperative', 'honorific']],
        ['ich rufe an', ['present', 'indicative', 'main-clause']],
        ['er/sie/es ruft an', ['present', 'indicative', 'main-clause']],
        ['er/sie/es rufe an', ['present', 'subjunctive-i', 'main-clause']],
        ['wir haben angerufen', ['perfect', 'plural']],
        ['angerufen', ['participle-2', 'perfect']],
        ['Höflichkeitsform', ['imperative', 'present']],
        ['zu gehender', ['participle', 'gerundive']],
        ['haben', ['auxiliary verb']],
      ]);
      expect(v.table).toEqual(['ruft an', 'rufe an', 'angerufen']);
      expect(v.plurals).toEqual([]);
      expect(v.auxiliary).toBe('haben');
      expect(v.forms.map((f) => [f.role, f.form])).toEqual([
        ['present3sg', 'ruft an'],
        ['participle2', 'angerufen'],
      ]);
      expect(parse('freuen', 'verb', [['ich freue mich', ['present']]]).table).toEqual(['freue']);
      // Without a mood in the data, "er freue" must not be taken for the third person.
      expect(parse('freuen', 'verb', [['er/sie/es freue sich', ['present']]]).forms).toEqual([]);
      expect(parse('freuen', 'verb', [['du freutest dich', ['past']]]).forms).toEqual([]);
    });

    it('adjectives lose the article, personal pronouns their mixed table', () => {
      expect(
        parse('schön', 'adj', [
          ['am schönsten', ['superlative']],
          ['der schöne', ['nominative', 'weak']],
          ['er ist schön', ['predicative']],
        ]).table,
      ).toEqual(['schönsten', 'schöne']);
      expect(parse('ihr', 'pron', [['dich', ['accusative', 'singular']]]).table).toEqual([]);
    });

    it('translations are separate words without stray spaces', () => {
      const v = parse('anrufen', 'verb', [], {
        translations: [
          { lang_code: 'en', word: 'call , to call ( on ), to phone', sense_index: '1' },
          { lang_code: 'en', word: 'give a ring', sense_index: '1' },
        ],
      });
      expect(v.senses[0]!.translations).toEqual(['call', 'call (on)', 'phone', 'give a ring']);
    });
  });

  it('never invents a gender: no tag or conflicting tags give null', () => {
    const none = parseKaikkiLine(
      JSON.stringify({ word: 'X', pos: 'noun', lang_code: 'de', senses: [{ glosses: ['x'] }] }),
      'en',
    );
    const both = parseKaikkiLine(
      JSON.stringify({
        word: 'Y',
        pos: 'noun',
        lang_code: 'de',
        senses: [{ glosses: ['y'], tags: ['masculine', 'neuter'] }],
      }),
      'en',
    );
    expect(none.kind === 'entry' && none.entry.article).toBeNull();
    expect(both.kind === 'entry' && both.entry.article).toBeNull();
  });

  it('classifies malformed, other-language and form-of lines', () => {
    expect(parseKaikkiLine('{nope', 'en').kind).toBe('malformed');
    expect(parseKaikkiLine('[1]', 'en').kind).toBe('malformed');
    expect(parseKaikkiLine('{"word":"a","pos":"noun","lang_code":"fr"}', 'en')).toEqual({
      kind: 'skip',
      reason: 'other_language',
    });
    const fo = parseKaikkiLine(
      '{"word":"ging","pos":"verb","lang_code":"de","senses":[{"glosses":["x"],"form_of":[{"word":"gehen"}]}]}',
      'en',
    );
    expect(fo.kind).toBe('form_of');
  });
});

describe('kaikki import', () => {
  it('imports the English edition, skips malformed lines and counts them', async () => {
    const stats = await importKaikki(db, {
      edition: 'en',
      source: openLines(fx('kaikki-en.jsonl')),
      revision: 'enwiktionary test',
      batchSize: 3,
    });
    expect(stats.malformed).toBe(2);
    expect(stats.otherLanguage).toBe(1);
    expect(stats.entries).toBe(12);
    expect(stats.formOfLinks).toBe(2);
    expect(stats.formOfLinked).toBe(1);

    const [brot] = await entryOf('Brot');
    expect(brot).toMatchObject({
      article: 'das',
      plurals: ['Brote'],
      source: 'en-wiktionary',
      sourceRevision: 'enwiktionary test',
      pos: 'noun',
    });
    expect(brot!.ipa).toEqual(['/bʁoːt/']);
    expect((brot!.audioFiles as { file: string }[])[0]!.file).toBe('De-Brot.ogg');
    // The three different "Band" entries keep their own gender.
    const bands = await entryOf('Band');
    expect(bands.map((b) => b.article).sort()).toEqual(['das', 'der', 'die']);
    expect((await entryOf('Joghurt'))[0]!.article).toBeNull();
    expect((await entryOf('Leute'))[0]!.article).toBeNull();
  });

  it('keeps verb data: auxiliary, separable only when the data shows it, never guesses', async () => {
    const [gehen] = await entryOf('gehen');
    expect(gehen!.auxiliary).toBe('sein');
    expect(gehen!.separable).toBeNull();
    expect(
      (gehen!.forms as { role: string; form: string }[]).map((f) => `${f.role}:${f.form}`),
    ).toEqual(
      expect.arrayContaining(['preterite:ging', 'participle2:gegangen', 'present3sg:geht']),
    );
    const [anrufen] = await entryOf('anrufen');
    expect(anrufen).toMatchObject({ separable: true, auxiliary: 'haben' });
  });

  it('builds the form table (forms[] and form_of entries) and skips metadata rows', async () => {
    const [gehen] = await entryOf('gehen');
    const forms = await db
      .select()
      .from(dictionaryForm)
      .where(eq(dictionaryForm.entryId, gehen!.id));
    const names = forms.map((f) => f.formNormalised);
    expect(names).toContain('ging');
    expect(names).toContain('gegangen');
    expect(names).toContain('gingen');
    expect(names).not.toContain('7 strong');
    expect(names).not.toContain('sein');
    const [schoen] = await entryOf('schön');
    const sf = await db.select().from(dictionaryForm).where(eq(dictionaryForm.entryId, schoen!.id));
    expect(sf.map((f) => f.formNormalised)).toContain('schönsten');
    const [brot] = await entryOf('Brot');
    const bf = await db.select().from(dictionaryForm).where(eq(dictionaryForm.entryId, brot!.id));
    expect(bf.map((f) => f.formNormalised)).not.toContain('de-ndecl');
  });

  it('is idempotent: a second run changes no row counts', async () => {
    const count = async () => ({
      e: (await db.select({ n: sql<number>`count(*)::int` }).from(dictionaryEntry))[0]!.n,
      f: (await db.select({ n: sql<number>`count(*)::int` }).from(dictionaryForm))[0]!.n,
    });
    const before = await count();
    const stats = await importKaikki(db, {
      edition: 'en',
      source: openLines(fx('kaikki-en.jsonl')),
    });
    expect(await count()).toEqual(before);
    expect(stats.formOfLinked).toBe(1);
  });

  it('imports the German edition next to the English one (gender from the top-level tag)', async () => {
    await importKaikki(db, { edition: 'de', source: openLines(fx('kaikki-de.jsonl')) });
    const [brot] = await entryOf('Brot', 'de-wiktionary');
    expect(brot!.article).toBe('das');
    const senses = brot!.senses as { glosses: string[]; translations?: string[] }[];
    expect(senses[0]!.translations).toEqual(['bread']);
    // A translation without a sense index is not attached to a guessed sense.
    expect(senses.at(-1)!.translations).toEqual(['loaf']);
    const [anrufen] = await entryOf('anrufen', 'de-wiktionary');
    expect(anrufen!.separable).toBe(true);
    const [brote] = await db
      .select()
      .from(dictionaryForm)
      .where(eq(dictionaryForm.entryId, brot!.id));
    expect(brote!.formNormalised).toBe('brote');
  });

  it('can be resumed from a line offset', async () => {
    const stats = await importKaikki(db, {
      edition: 'en',
      source: openLines(fx('kaikki-en.jsonl')),
      skipLines: 100,
    });
    expect(stats.entries).toBe(0);
  });
});

describe('tatoeba import', () => {
  const files = () => ({
    links: openLines(fx('deu-eng_links.tsv')),
    sentences: openLines(fx('deu_sentences_detailed.tsv')),
    english: openLines(fx('eng_sentences_detailed.tsv')),
    audio: openLines(fx('deu_sentences_with_audio.tsv')),
  });

  it('keeps German sentences with an English translation and stores authors', async () => {
    const stats = await importTatoeba(db, files());
    expect(stats.sentences).toBe(9); // ids 1-9 (10 has no translation, 11 is French)
    expect(stats.translations).toBe(10); // sentence 1 has two translations
    expect(stats.malformed).toBeGreaterThanOrEqual(2);
    const s = await db.select().from(tatoebaSentence);
    expect(s.map((r) => r.id).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(s.find((r) => r.id === 2)!.author).toBe('bob');
    expect(s.find((r) => r.id === 5)!.author).toBeNull();
    const tr = await db.select().from(tatoebaTranslation);
    expect(tr.find((r) => r.sentenceId === 2)!.text).toBe('The bread is fresh.');
    // Sentence 1 has two translations; the lowest English id is attached to the lowest German id only once.
    expect(tr.filter((r) => r.sentenceId === 1)).toHaveLength(2);
  });

  it('drops audio with an empty licence and tags non-commercial licences', async () => {
    const audio = await db.select().from(tatoebaAudio);
    const byId = new Map(audio.map((a) => [a.id, a]));
    expect(byId.has(5002)).toBe(false); // empty licence
    expect(byId.has(5004)).toBe(false); // \N licence
    expect(byId.has(5006)).toBe(false); // sentence 10 was not imported
    expect(byId.has(5007)).toBe(false); // no author
    expect(byId.get(5001)).toMatchObject({ licence: 'CC BY 4.0', ncLicence: false, author: 'bob' });
    expect(byId.get(5003)).toMatchObject({ licence: 'CC BY-NC 4.0', ncLicence: true });
    expect(byId.get(5005)!.ncLicence).toBe(false);
  });

  it('reports drop counters', async () => {
    const stats = await importTatoeba(db, { audio: openLines(fx('deu_sentences_with_audio.tsv')) });
    expect(stats).toMatchObject({
      audioRead: 7,
      audioDroppedNoLicence: 2,
      audioDroppedNoAuthor: 1,
      audioDroppedNoSentence: 1,
      audioNc: 1,
      audio: 3,
    });
  });

  it('is idempotent', async () => {
    const n = async () => [
      (await db.select().from(tatoebaSentence)).length,
      (await db.select().from(tatoebaTranslation)).length,
      (await db.select().from(tatoebaAudio)).length,
    ];
    const before = await n();
    await importTatoeba(db, files());
    expect(await n()).toEqual(before);
  });

  it('classifies NC licences', () => {
    expect(isNcLicence('CC BY-NC 4.0')).toBe(true);
    expect(isNcLicence('CC BY-NC-SA 4.0')).toBe(true);
    expect(isNcLicence('CC BY 4.0')).toBe(false);
    expect(isNcLicence('CC0 1.0')).toBe(false);
  });
});

describe('frequency import', () => {
  it('imports a Leipzig list with estimated bands, skipping numbers and malformed lines', async () => {
    const stats = await importFrequency(db, {
      source: openLines(fx('leipzig-words.txt')),
      sourceName: 'test-leipzig',
    });
    expect(stats.malformed).toBe(1);
    expect(stats.skippedTokens).toBe(1);
    const rows = await db
      .select()
      .from(wordFrequency)
      .where(eq(wordFrequency.source, 'test-leipzig'));
    const brot = rows.find((r) => r.lemmaNormalised === 'brot')!;
    expect(brot.count).toBe(2100); // Brot + brot merged
    expect(brot.band).toBe(1);
    expect(rows.find((r) => r.lemmaNormalised === 'die')!.rank).toBe(1);
  });

  it('lemmatises only unambiguous forms and is repeatable', async () => {
    const run = () =>
      importFrequency(db, {
        source: openLines(fx('leipzig-words.txt')),
        sourceName: 'test-lemma',
        lemmatise: true,
      });
    const stats = await run();
    expect(stats.lemmatised).toBeGreaterThanOrEqual(3); // ging, geht -> gehen; Brote -> Brot
    const rows = await db
      .select()
      .from(wordFrequency)
      .where(eq(wordFrequency.source, 'test-lemma'));
    const gehen = rows.find((r) => r.lemmaNormalised === 'gehen')!;
    expect(gehen.count).toBe(12000);
    expect(rows.some((r) => r.lemmaNormalised === 'ging')).toBe(false);
    await run();
    expect(
      (await db.select().from(wordFrequency).where(eq(wordFrequency.source, 'test-lemma'))).length,
    ).toBe(rows.length);
  });

  it('reads hermitdave format and labels CEFR as estimated', async () => {
    await importFrequency(db, {
      source: openLines(fx('hermit-de.txt')),
      sourceName: 'test-hermit',
    });
    const rows = await db
      .select()
      .from(wordFrequency)
      .where(eq(wordFrequency.source, 'test-hermit'));
    expect(rows.map((r) => r.lemmaNormalised)).toEqual(['ich', 'du', 'brot']);
    expect(bandForRank(1)).toBe(1);
    expect(bandForRank(5000)).toBe(4);
    expect(bandForRank(50000)).toBe(6);
    expect(estimatedCefr(1)).toEqual({ level: 'A1', estimated: true });
    expect(estimatedCefr(6).level).toBe('C2');
  });
});
