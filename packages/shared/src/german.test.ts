import { describe, expect, it } from 'vitest';
import { inputTypeOf, lemmaOf, normalizeLemma, normalizeTags, stripArticle } from './german.js';
import { createNoteSchema } from './schemas/note.js';

describe('german text utilities', () => {
  it('strips a leading article and lower-cases for matching', () => {
    expect(stripArticle('das  Brot')).toBe('Brot');
    expect(normalizeLemma('Das Brot')).toBe('brot');
    expect(normalizeLemma('  Brot ')).toBe('brot');
  });

  it('keeps umlauts and ß (they distinguish words)', () => {
    expect(normalizeLemma('schön')).not.toBe(normalizeLemma('schon'));
    expect(normalizeLemma('Straße')).toBe('straße');
  });

  it('does not strip article-like prefixes inside words', () => {
    expect(normalizeLemma('Dasein')).toBe('dasein');
    expect(normalizeLemma('Diele')).toBe('diele');
  });

  it('uses the infinitive as the lemma of verbs (ging → gehen)', () => {
    expect(lemmaOf({ german: 'ging', infinitive: 'gehen', wordType: 'verb' })).toBe('gehen');
    expect(lemmaOf({ german: 'Brot', wordType: 'noun' })).toBe('brot');
  });

  it('normalises tags: lower-case, trimmed, unique', () => {
    expect(normalizeTags([' Food ', 'food', 'A1,B', ''])).toEqual(['food', 'a1b']);
  });

  it('derives the input type from the word type', () => {
    expect(inputTypeOf('sentence')).toBe('sentence');
    expect(inputTypeOf('phrase')).toBe('phrase');
    expect(inputTypeOf('noun')).toBe('word');
  });
});

describe('note validation', () => {
  const base = { deckId: '0b1c3a52-6f3b-4c2e-9a1f-2d5a6b7c8d9e', german: 'Brot', english: 'bread' };

  it('requires an article for nouns (never guessed)', () => {
    const r = createNoteSchema.safeParse({ ...base, wordType: 'noun' });
    expect(r.success).toBe(false);
    expect(
      createNoteSchema.safeParse({ ...base, wordType: 'noun', article: 'das', plural: 'Brote' })
        .success,
    ).toBe(true);
  });

  it('never lets a sentence or phrase have an article, plural or infinitive', () => {
    for (const wordType of ['sentence', 'phrase'] as const) {
      expect(createNoteSchema.safeParse({ ...base, wordType, article: 'das' }).success).toBe(false);
      expect(createNoteSchema.safeParse({ ...base, wordType, plural: 'x' }).success).toBe(false);
      expect(createNoteSchema.safeParse({ ...base, wordType, infinitive: 'x' }).success).toBe(
        false,
      );
      expect(createNoteSchema.safeParse({ ...base, wordType }).success).toBe(true);
    }
  });

  it('allows an infinitive only on verbs', () => {
    expect(
      createNoteSchema.safeParse({ ...base, wordType: 'verb', infinitive: 'gehen' }).success,
    ).toBe(true);
    expect(
      createNoteSchema.safeParse({ ...base, wordType: 'adjective', infinitive: 'gehen' }).success,
    ).toBe(false);
  });

  it('normalises tags and cleans whitespace', () => {
    const r = createNoteSchema.parse({
      ...base,
      german: '  Guten   Tag ',
      tags: [' Food', 'food'],
    });
    expect(r.german).toBe('Guten Tag');
    expect(r.tags).toEqual(['food']);
  });
});
