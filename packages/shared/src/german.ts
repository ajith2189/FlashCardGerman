import type { WordType } from './constants.js';

const LEADING_ARTICLE = /^(der|die|das)\s+/i;

/** NFC, trimmed, single spaces. */
export function cleanText(text: string): string {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/** Removes a leading der/die/das ("das Brot" → "Brot"). */
export function stripArticle(text: string): string {
  return cleanText(text).replace(LEADING_ARTICLE, '');
}

/**
 * Lemma key for duplicate detection and lookups: article-free, lower-cased, NFC.
 * Umlauts and ß are kept (they distinguish words: schon/schön).
 */
export function normalizeLemma(text: string): string {
  return stripArticle(text).toLocaleLowerCase('de');
}

/** The lemma of a note: the infinitive for verbs, otherwise the German text. */
export function lemmaOf(note: {
  german: string;
  infinitive?: string | null;
  wordType: WordType;
}): string {
  return normalizeLemma(
    note.wordType === 'verb' && note.infinitive ? note.infinitive : note.german,
  );
}

/** Tags are lower-case, trimmed, unique, without commas. */
export function normalizeTag(tag: string): string {
  return cleanText(tag).toLocaleLowerCase('de').replace(/,/g, '');
}

export function normalizeTags(tags: readonly string[]): string[] {
  return [...new Set(tags.map(normalizeTag).filter((t) => t.length > 0))];
}

/** Input type shown to the user, derived from the word type. */
export function inputTypeOf(wordType: WordType): 'word' | 'phrase' | 'sentence' {
  return wordType === 'sentence' ? 'sentence' : wordType === 'phrase' ? 'phrase' : 'word';
}
