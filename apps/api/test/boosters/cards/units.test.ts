import { describe, expect, it } from 'vitest';
import { findClozeGaps, findSeparableVerb, separableParticle } from '@gvs/shared';
import type { ClozeWord, DictionaryForms } from '@gvs/shared';
import { tenseCells } from '../../../src/modules/boosters/cards/conjugation.js';

const word = (over: Partial<ClozeWord>): ClozeWord => ({
  german: 'Brot',
  wordType: 'noun',
  plural: null,
  infinitive: null,
  grammar: {},
  ...over,
});
const dict = (forms: string[], separable: boolean | null = null): DictionaryForms => ({
  forms,
  separable,
});
/** The hidden words, or the reason why there are none. */
function gaps(sentence: string, w: ClozeWord, d?: DictionaryForms) {
  const found = findClozeGaps(sentence, w, d);
  return 'reason' in found ? found.reason : found.gaps.map((g) => sentence.slice(g.start, g.end));
}

const anrufen = word({
  german: 'anrufen',
  wordType: 'verb',
  infinitive: 'anrufen',
  grammar: {
    separable: true,
    principalParts: {
      present3sg: ['ruft an'],
      preterite: ['rief an'],
      participle2: ['angerufen'],
      'infinitive-zu': ['anzurufen'],
    },
  },
});

describe('gaps for a word', () => {
  it('finds the word itself, not a part of another word', () => {
    expect(gaps('Ich kaufe ein Brot.', word({}))).toEqual(['Brot']);
    expect(gaps('Das Brotmesser und der Brot-Korb sind neu.', word({}))).toBe('word_not_found');
    expect(gaps('Das Käsebrot schmeckt.', word({}))).toBe('word_not_found');
  });

  it('respects umlauts and ß as letters', () => {
    const schon = word({ german: 'schon', wordType: 'adverb' });
    expect(gaps('Das ist schön.', schon)).toBe('word_not_found');
    expect(gaps('Bist du schon da?', schon)).toEqual(['schon']);
    expect(gaps('Die Bären schlafen.', word({ german: 'Bär' }))).toBe('word_not_found');
    expect(gaps('Die Straße ist lang.', word({ german: 'Straß' }))).toBe('word_not_found');
  });

  it('uses inflected forms only when the note or the dictionary has them', () => {
    expect(gaps('Die Brote sind frisch.', word({}))).toBe('word_not_found');
    expect(gaps('Die Brote sind frisch.', word({ plural: 'Brote' }))).toEqual(['Brote']);
    expect(gaps('Die Brote sind frisch.', word({}), dict(['Brote']))).toEqual(['Brote']);
    const gehen = word({ german: 'gehen', wordType: 'verb', infinitive: 'gehen' });
    expect(gaps('Er ging nach Hause.', gehen)).toBe('word_not_found');
    const known = { ...gehen, grammar: { principalParts: { preterite: ['ging'] } } };
    expect(gaps('Er ging nach Hause.', known)).toEqual(['ging']);
    expect(
      gaps(
        'Das ist am schönsten.',
        word({ german: 'schön', wordType: 'adjective' }),
        dict(['am schönsten']),
      ),
    ).toEqual(['schönsten']);
  });

  it('keeps capital letters apart, except at the start of a sentence', () => {
    const essen = word({ german: 'essen', wordType: 'verb', infinitive: 'essen' });
    expect(gaps('Das Essen ist gut.', essen)).toBe('word_not_found');
    expect(gaps('Wir essen das Essen.', essen)).toEqual(['essen']);
    expect(gaps('Essen wir jetzt?', essen)).toEqual(['Essen']);
    expect(gaps('Er fragt: „Essen wir?“', essen)).toEqual(['Essen']);
    expect(gaps('Wir essen.', word({ german: 'Essen' }))).toBe('word_not_found');
  });

  it('leaves out both parts of a separated verb, and joined forms as one', () => {
    expect(gaps('Er ruft mich morgen an.', anrufen)).toEqual(['ruft', 'an']);
    expect(gaps('Er hat mich angerufen.', anrufen)).toEqual(['angerufen']);
    expect(gaps('Vergiss nicht, mich anzurufen!', anrufen)).toEqual(['anzurufen']);
    expect(gaps('Ich warte, bis er anruft.', anrufen)).toEqual(['anruft']);
    expect(gaps('Rief er dich an?', anrufen)).toEqual(['Rief', 'an']);
  });

  it('does not guess a separated form that is not in the data', () => {
    expect(gaps('Ich rufe dich morgen an.', anrufen)).toBe('word_not_found');
    expect(gaps('Ich rufe dich morgen an.', anrufen, dict(['rufe an']))).toEqual(['rufe', 'an']);
  });

  it('works for reflexive verbs and phrases', () => {
    const freuen = word({ german: 'sich freuen', wordType: 'verb', infinitive: 'sich freuen' });
    expect(gaps('Wir freuen uns sehr.', freuen)).toEqual(['freuen']);
    const phrase = word({ german: 'auf jeden Fall', wordType: 'phrase' });
    expect(gaps('Ich komme auf jeden Fall mit.', phrase)).toEqual(['auf jeden Fall']);
  });

  it('says why there is no gap', () => {
    expect(gaps('Brot!', word({}))).toBe('whole_sentence');
    expect(gaps('Brot, Brot, Brot und Brot.', word({}))).toBe('too_many_gaps');
    expect(gaps('Ich bin da.', word({ german: 'Ich bin da.', wordType: 'sentence' }))).toBe(
      'sentence_note',
    );
  });
});

describe('separable verbs in a sentence (recognising)', () => {
  const facts = {
    infinitive: 'anrufen',
    separable: true,
    forms: ['ruft an', 'rief an', 'angerufen', 'anzurufen'],
  };
  const marked = (text: string, f: Parameters<typeof findSeparableVerb>[1] = facts) =>
    findSeparableVerb(text, f).map((r) => text.slice(r.start, r.end));

  it.each([
    ['Ich rufe dich morgen an.', ['rufe', 'an']],
    ['Ruf mich an!', ['Ruf', 'an']],
    ['Wir riefen sie gestern an, weil sie krank war.', ['riefen', 'an']],
    ['Ich rufe dich und deine Mutter an.', ['rufe', 'an']],
    ['Ich rufe an und frage.', ['rufe', 'an']],
    ['Ich habe ihn angerufen.', ['angerufen']],
    ['Er versucht, mich anzurufen.', ['anzurufen']],
    ['Wenn du anrufst, freue ich mich.', ['anrufst']],
    ['Kannst du mich anrufen?', ['anrufen']],
  ])('%s', (text, parts) => expect(marked(text)).toEqual(parts));

  it.each([
    'Ich denke an dich.',
    'Ich rufe an der Tür.',
    'Er ruft laut, und sie kommt an.',
    'Er ruft laut und sie kommt an.',
    'Der Anruf kam spät.',
    'Ich rufe den Arzt.',
    'Sie kommt morgen an.',
  ])('marks nothing in: %s', (text) => expect(marked(text)).toEqual([]));

  it('knows the vowel change of the third person and "zu" after the particle', () => {
    const anfangen = { infinitive: 'anfangen', separable: true, forms: ['fängt an', 'angefangen'] };
    expect(marked('Du fängst an zu lachen.', anfangen)).toEqual(['fängst', 'an']);
  });

  it('marks nothing unless the data shows that the verb is separable', () => {
    const text = 'Ich rufe dich an. Kannst du mich anrufen?';
    expect(marked(text, { infinitive: 'anrufen', forms: [] })).toEqual([]);
    expect(marked(text, { ...facts, separable: false })).toEqual([]);
    expect(marked('Er versteht dich.', { infinitive: 'verstehen', forms: ['versteht'] })).toEqual(
      [],
    );
  });

  it('reads the particle off the forms', () => {
    expect(separableParticle(facts)).toBe('an');
    expect(
      separableParticle({ infinitive: 'abgeben', separable: true, forms: ['abgegeben'] }),
    ).toBe('ab');
    expect(
      separableParticle({ infinitive: 'zugeben', separable: true, forms: ['zuzugeben'] }),
    ).toBe('zu');
    // The infinitive alone does not say whether it is "her" or "heraus".
    expect(separableParticle({ infinitive: 'herausgehen', separable: true, forms: [] })).toBeNull();
  });
});

describe('conjugation cells', () => {
  const f = (form: string, ...tags: string[]) => ({ form, tags });

  it('uses plain tags as they are', () => {
    expect(
      tenseCells(
        [
          f('ging', 'preterite', 'first-person', 'third-person', 'singular'),
          f('gingst', 'preterite', 'second-person', 'singular'),
          f('gingen', 'preterite', 'first-person', 'third-person', 'plural'),
          f('gehe', 'present', 'first-person', 'singular'),
        ],
        'preterite',
      ),
    ).toEqual(['ging', 'gingst', 'ging', 'gingen', null, 'gingen']);
  });

  it('separates merged tags where only one reading is left', () => {
    const forms = [
      f('gehe', 'present', 'first-person', 'singular', 'subjunctive-i', 'third-person'),
      f('gehst', 'present', 'second-person', 'singular'),
      f('geht', 'present', 'singular', 'third-person', 'plural', 'second-person', 'imperative'),
    ];
    // "wir gehen" is not in the data (it equals the infinitive), so it stays missing.
    expect(tenseCells(forms, 'present', new Map([[2, 'geht']]))).toEqual([
      'gehe',
      'gehst',
      'geht',
      null,
      'geht',
      null,
    ]);
  });

  it('leaves a cell empty when the merged tags stay ambiguous', () => {
    const forms = [f('geht', 'present', 'singular', 'third-person', 'plural', 'second-person')];
    const cells = tenseCells(forms, 'present');
    expect(cells[1]).toBeNull(); // never "du geht"
    expect(cells[5]).toBeNull();
  });

  it('ignores subordinate clauses and compound tenses', () => {
    const forms = [
      f('anrufe', 'present', 'first-person', 'singular', 'subordinate-clause'),
      f('rufe an', 'present', 'first-person', 'singular'),
      f('habe angerufen', 'perfect', 'present', 'first-person', 'singular'),
    ];
    expect(tenseCells(forms, 'present')[0]).toBe('rufe an');
  });
});
