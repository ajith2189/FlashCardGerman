/**
 * Source row + mapping → note draft. The rule of this file: grammar is only taken over when the source states it.
 * Nothing is derived, completed or guessed; what is missing stays null and is flagged.
 */
import { cleanText, lemmaOf, normalizeTags } from '@gvs/shared';
import type { Article, WordType } from '@gvs/shared';
import type { FieldMap } from './mapping.js';
import type { DraftNote, SourceRow, StagedRow } from './types.js';

/** Stated genders. "m/f/n" is the same statement as der/die/das. */
const ARTICLE_VALUES: Record<string, Article> = {
  der: 'der',
  die: 'die',
  das: 'das',
  m: 'der',
  f: 'die',
  n: 'das',
  'm.': 'der',
  'f.': 'die',
  'n.': 'das',
};
/** "das Brot": an article and exactly one capitalised word. "Das stimmt" and "der alte Mann" do not match. */
const ARTICLE_AND_NOUN = /^([Dd]er|[Dd]ie|[Dd]as) (\p{Lu}[\p{L}\p{M}]*(?:-[\p{L}\p{M}]+)*)$/u;
const CAPITALISED_WORD = /^\p{Lu}[\p{L}\p{M}]*(?:-[\p{L}\p{M}]+)*$/u;

const isSentence = (s: string) => /[.!?…]["“”«»]?$/.test(s) && /\s/.test(s);

type Result = Pick<StagedRow, 'draft' | 'error' | 'warnings'>;

export function buildDraft(src: SourceRow, map: FieldMap | null): Result {
  const warnings: string[] = src.warning ? [src.warning] : [];
  const fail = (error: string): Result => ({ draft: null, error, warnings });
  if (src.broken) return fail(src.broken);
  if (!map) return fail('This note type is not selected for import.');

  const cell = (i: number | undefined) => (i === undefined ? '' : cleanText(src.text[i] ?? ''));
  const source = cell(map.german);
  const english = cell(map.english);
  if (!source && !english) return fail('The German and the English field are empty.');
  if (!source) return fail('The German field is empty.');
  if (!english) return fail('The English field is empty.');
  if (source.length > 500) return fail('The German text is longer than 500 characters.');
  if (english.length > 500) return fail('The English text is longer than 500 characters.');

  const flags: Record<string, string> = {};
  const flag = (field: string, message: string) => {
    flags[field] = message;
    warnings.push(message);
  };

  let german = source;
  let article: Article | null = null;
  let plural: string | null = null;
  let wordType: WordType = isSentence(source) ? 'sentence' : 'other';
  const statedArticle = cell(map.article).toLocaleLowerCase('de');
  const statedPlural = cell(map.plural);

  if (wordType === 'sentence') {
    if (statedArticle || statedPlural)
      warnings.push('A sentence has no article or plural, so these were left out.');
  } else {
    const split = ARTICLE_AND_NOUN.exec(source);
    const inText = split ? (split[1]!.toLowerCase() as Article) : null;
    if (split) german = split[2]!;
    const inColumn = Object.hasOwn(ARTICLE_VALUES, statedArticle)
      ? ARTICLE_VALUES[statedArticle]!
      : null;
    if (inText && inColumn && inText !== inColumn)
      flag(
        'article',
        `The file gives two articles (${inText} and ${inColumn}). Please choose one.`,
      );
    else if (statedArticle && !inColumn && !inText)
      flag(
        'article',
        `"${statedArticle.slice(0, 40)}" is not der, die or das. The article was left empty.`,
      );
    else article = inText ?? inColumn;

    if (statedPlural) {
      const form = statedPlural.replace(/^die /i, '');
      if (/^[-–—~¨"/]/.test(form) || !/^\p{L}/u.test(form) || form.length > 120)
        flag(
          'plural',
          `The plural "${statedPlural.slice(0, 40)}" is not a full word. It was left empty.`,
        );
      else plural = form;
    }
    if (article || plural || inText || inColumn) wordType = 'noun';
    if (wordType === 'noun') {
      if (!article && !flags.article) flag('article', 'No article in the file. Please add it.');
      if (!plural && !flags.plural) flag('plural', 'No plural in the file.');
    } else if (/^(der|die|das) /i.test(german)) {
      warnings.push(
        'The article could not be separated from the text, so the text was kept as it is.',
      );
    } else if (!flags.article && CAPITALISED_WORD.test(german)) {
      flag('article', 'No article in the file. If this is a noun, add its article.');
    }
  }

  const tags = normalizeTags([...src.tags, ...cell(map.tags).split(/[,;]+/)]);
  const usable = tags.filter((t) => t.length <= 40).slice(0, 20);
  if (usable.length < tags.length) warnings.push('Some tags were left out (too long or too many).');

  const exampleGerman = cell(map.example);
  const exampleEnglish = cell(map.exampleEnglish);
  const licence = cell(map.licence).slice(0, 500) || null;
  let example: DraftNote['example'] = null;
  let usageNotes: string | null = null;
  if (exampleGerman.length > 500 || exampleEnglish.length > 500)
    warnings.push('The example is longer than 500 characters and was left out.');
  else if (exampleGerman && exampleEnglish)
    example = {
      german: exampleGerman,
      english: exampleEnglish,
      licence: licence?.slice(0, 100) ?? null,
    };
  else if (exampleGerman) {
    // An example needs its translation; without one the sentence is kept as a usage note.
    usageNotes = `Example: ${exampleGerman}`;
    warnings.push('The example has no translation. It is kept as a usage note.');
  }

  const hasRecording =
    map.audio !== undefined ? (src.sounds[map.audio] ?? false) : src.sounds.some(Boolean);
  if (hasRecording)
    flag(
      'audio',
      'The recording is not imported: its speaker and licence are unknown and it could be computer-generated.',
    );

  return {
    error: null,
    warnings,
    draft: {
      german,
      english,
      article,
      plural,
      wordType,
      tags: usable,
      usageNotes,
      example,
      image: map.image === undefined ? null : (src.images[map.image] ?? null),
      licence,
      hasRecording,
      flags,
      lemma: lemmaOf({ german, wordType }),
    },
  };
}
