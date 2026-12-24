/** Requests and responses of the "cards" booster group. Owned by that Wave 4 stream (docs/OWNERSHIP.md §8). */
import { z } from 'zod';
import type { WordType } from '../../constants.js';
import { cleanText, stripArticle } from '../../german.js';
import {
  articleSchema,
  cardSummarySchema,
  clozeSchema,
  noteSchema,
  validateNoteForms,
  wordTypeSchema,
} from '../note.js';

// ---- gap (cloze) cards ------------------------------------------------------------------------------------

/** Why no gap card can be made from a sentence. */
export const CLOZE_REASONS = [
  'sentence_note',
  'word_not_found',
  'whole_sentence',
  'too_many_gaps',
] as const;
export const clozeReasonSchema = z.enum(CLOZE_REASONS);
export type ClozeReason = z.infer<typeof clozeReasonSchema>;

export const clozeReasonText: Record<ClozeReason, string> = {
  sentence_note: 'This entry is a whole sentence, so there is no single word to leave out.',
  word_not_found: 'The word was not found in this sentence in a form that the dictionary confirms.',
  whole_sentence: 'Nothing would be left of this sentence.',
  too_many_gaps: 'The word occurs too often in this sentence.',
};

export const clozeQuerySchema = z.object({ noteId: z.uuid() });

export const clozeOptionSchema = z.object({
  exampleId: z.string(),
  /** Offsets of `gaps` refer to this text. */
  german: z.string(),
  english: z.string(),
  gaps: clozeSchema.shape.gaps.nullable(),
  /** Set when `gaps` is null. */
  reason: clozeReasonSchema.nullable(),
  /** The gap card that already exists for this sentence. */
  cardId: z.string().nullable(),
});
export type ClozeOption = z.infer<typeof clozeOptionSchema>;
export const clozeOptionsSchema = z.object({ options: z.array(clozeOptionSchema) });
export type ClozeOptions = z.infer<typeof clozeOptionsSchema>;

export const createClozeSchema = z.object({ noteId: z.uuid(), exampleId: z.uuid() });
export type CreateCloze = z.infer<typeof createClozeSchema>;
/** 201 for a new card, 200 when this sentence already had one. */
export const createdClozeSchema = z.object({ created: z.boolean(), card: cardSummarySchema });
export type CreatedCloze = z.infer<typeof createdClozeSchema>;

// ---- leech rescue -----------------------------------------------------------------------------------------

export const leechesSchema = z.object({
  items: z.array(
    z.object({
      note: noteSchema,
      /** Most lapses of one of its flagged cards. */
      lapses: z.number().int(),
      /** Every card of the note is suspended. */
      suspended: z.boolean(),
    }),
  ),
});
export type Leeches = z.infer<typeof leechesSchema>;

const hookText = z.string().transform(cleanText).pipe(z.string().min(1).max(500));

/** A suggestion is never saved by the server; the user saves it with PUT .../memory-hook. */
export const hookSuggestionSchema = z.object({ text: hookText, source: z.literal('ai') });
export type HookSuggestion = z.infer<typeof hookSuggestionSchema>;

export const updateMemoryHookSchema = z.object({
  /** null removes the hook. */
  text: hookText.nullable(),
  /** 'ai' only for a suggestion that is saved unchanged. */
  source: z.enum(['ai', 'user']).default('user'),
});
export type UpdateMemoryHook = z.input<typeof updateMemoryHookSchema>;

const optionalForm = z
  .string()
  .transform(cleanText)
  .pipe(z.string().max(120))
  .transform((v) => v || null)
  .nullable()
  .default(null);

const splitPartSchema = z
  .object({
    german: hookText,
    english: hookText,
    wordType: wordTypeSchema,
    article: articleSchema.nullable().default(null),
    plural: optionalForm,
    infinitive: optionalForm,
  })
  .superRefine((n, ctx) => validateNoteForms(n, ctx));

export const splitNoteSchema = z.object({
  /** Nothing is copied from the original: an article or plural is only stored when it is stated here. */
  parts: z.array(splitPartSchema).min(2).max(6),
  suspendOriginal: z.boolean().default(true),
});
export type SplitNote = z.input<typeof splitNoteSchema>;
export const splitResultSchema = z.object({ notes: z.array(noteSchema), original: noteSchema });
export type SplitResult = z.infer<typeof splitResultSchema>;

// ---- conjugation ------------------------------------------------------------------------------------------

/** Order of the forms in a tense: ich, du, er/sie/es, wir, ihr, sie/Sie. */
export const CONJUGATION_PERSONS = ['ich', 'du', 'er, sie, es', 'wir', 'ihr', 'sie, Sie'] as const;

/** null: the dictionary data does not say it. It is shown as missing, never filled in. */
const formCell = z.string().nullable();
export const conjugationSchema = z.object({
  infinitive: z.string().nullable(),
  /** Set when there is no table. */
  reason: z.enum(['not_a_verb', 'not_in_dictionary']).nullable(),
  table: z
    .object({
      present: z.array(formCell).length(6),
      preterite: z.array(formCell).length(6),
      /** The past tense as the entry's headline gives it, without a person. */
      past: formCell,
      participle: formCell,
      auxiliary: formCell,
      infinitiveZu: formCell,
      separable: z.boolean().nullable(),
      source: z.object({
        name: z.string(),
        url: z.string(),
        licence: z.string(),
        attribution: z.string(),
      }),
    })
    .nullable(),
});
export type Conjugation = z.infer<typeof conjugationSchema>;

// ---- finding a word in a sentence -------------------------------------------------------------------------
// Pure functions, used by the API (gap cards) and by the study screen (highlighting, also offline).

/** UTF-16 offsets into the sentence. */
export interface TextRange {
  start: number;
  end: number;
}

interface Token extends TextRange {
  text: string;
  /** First word of a sentence or quotation, where every word has a capital letter. */
  initial: boolean;
}

const WORD = /[\p{L}\p{M}\p{N}]+(?:[-'’][\p{L}\p{M}\p{N}]+)*/gu;

function tokenize(text: string): Token[] {
  let last = 0;
  return [...text.matchAll(WORD)].map((m) => {
    const start = m.index;
    const between = text.slice(last, start);
    const initial = last === 0 || /[.!?…:„“”"»«‚‘([–—]/.test(between);
    last = start + m[0].length;
    return { text: m[0], start, end: last, initial };
  });
}

const capitalize = (s: string) => s.charAt(0).toLocaleUpperCase('de') + s.slice(1);

/** Capital letters matter in German (essen, das Essen), except at the start of a sentence. */
const isForm = (t: Token, form: string) =>
  t.text === form || (t.initial && t.text === capitalize(form));

const words = (s: string) => s.split(' ').filter(Boolean);

/** The infinitive without "sich". */
const bareVerb = (s: string) => cleanText(s).replace(/^sich\s+/i, '');

/** Forms as the dictionary writes them, without "das" (das Brot) and "am" (am schönsten). */
const cleanForm = (s: string) => bareVerb(stripArticle(s)).replace(/^am\s+/i, '');

/** All forms in `grammar.principalParts`, whatever their role. */
export function principalForms(grammar: Record<string, unknown>): string[] {
  const parts = grammar.principalParts;
  if (typeof parts !== 'object' || parts === null) return [];
  return Object.values(parts)
    .flat()
    .filter((f): f is string => typeof f === 'string' && f.trim() !== '');
}

export interface VerbFacts {
  infinitive: string;
  /** As in the dictionary; undefined or null when it does not say. */
  separable?: boolean | null | undefined;
  /** Known forms, separated ones with a space ("ruft an"). */
  forms: readonly string[];
}

/** The separable particle ("an" of "anrufen"), read off the known forms. Null when they do not show one. */
export function separableParticle(facts: VerbFacts): string | null {
  if (facts.separable === false) return null;
  const infinitive = bareVerb(facts.infinitive).toLocaleLowerCase('de');
  if (infinitive.includes(' ')) return null;
  const starts = (p: string) => p.length >= 2 && infinitive.startsWith(p);
  for (const form of facts.forms) {
    const [finite, last, ...more] = words(bareVerb(form).toLocaleLowerCase('de'));
    if (finite && last && more.length === 0 && starts(last) && last.length < infinitive.length - 1)
      return last;
  }
  if (!facts.separable) return null;
  for (let n = 2; n < infinitive.length - 1; n++) {
    const p = infinitive.slice(0, n);
    const shows = (form: string) => {
      const f = form.toLocaleLowerCase('de');
      return f === `${p}zu${infinitive.slice(n)}` || (f.startsWith(`${p}ge`) && f !== infinitive);
    };
    if (facts.forms.some(shows)) return p;
  }
  return null;
}

/** Endings that finite forms of one stem can have. Only used to recognise a word that is in the sentence. */
const ENDINGS = ['', 'e', 'st', 't', 'en', 'est', 'et', 'n'];

function recognisable(finite: readonly string[], base: string): Set<string> {
  const stems = new Set([base.replace(/e?n$/, '')]);
  for (const f of finite) {
    stems.add(f);
    if (f.endsWith('t')) stems.add(f.slice(0, -1));
  }
  return new Set([...stems].flatMap((s) => ENDINGS.map((e) => s + e)));
}

const CONJUNCTION = /^(?:und|oder|aber|sondern|denn)$/;
/** After "und", these (or a noun) continue a list of objects; anything else starts a clause of its own. */
const OBJECT =
  /^(?:den|dem|das|die|der|dich|dir|mich|mir|ihn|ihm|uns|euch|(?:k|m|d|s)?ein\p{L}*|ihre?\p{L}*|unser\p{L}*|eur?e\p{L}*|\p{Lu}.*)$/u;

/** A particle closes its clause. "an" in "Ich denke an dich." does not, so it is a preposition. */
function closesClause(text: string, tokens: Token[], i: number): boolean {
  const next = tokens[i + 1];
  if (!next || !/^\s*$/.test(text.slice(tokens[i]!.end, next.start))) return true;
  if (CONJUNCTION.test(next.text) || next.text === 'als' || next.text === 'wie') return true;
  // "Er fängt an zu lachen."
  return next.text === 'zu' && /^\p{Ll}+n$/u.test(tokens[i + 2]?.text ?? '');
}

function sameClause(text: string, tokens: Token[], from: number, to: number): boolean {
  if (/[,;:.!?…]/.test(text.slice(tokens[from]!.end, tokens[to]!.start))) return false;
  for (let i = from + 1; i < to; i++)
    if (CONJUNCTION.test(tokens[i]!.text) && !OBJECT.test(tokens[i + 1]!.text)) return false;
  return true;
}

/**
 * Where a separable verb is in a sentence: both parts ("Ich [rufe] dich [an]") and joined forms ("angerufen").
 * `strict` accepts only the known forms; otherwise the finite part may also be another regular ending of a known
 * stem ("rufe" next to "ruft"), which is enough to recognise a word that is already there.
 */
export function findSeparableVerb(
  text: string,
  facts: VerbFacts,
  { strict = false } = {},
): TextRange[] {
  const particle = separableParticle(facts);
  if (!particle && !facts.separable) return [];
  const infinitive = bareVerb(facts.infinitive);
  const forms = facts.forms.map(bareVerb);
  const joined = new Set([infinitive, ...forms.filter((f) => !f.includes(' '))]);
  const known = forms.flatMap((f) => {
    const [finite, last, ...more] = words(f);
    return finite && last === particle && more.length === 0 ? [finite] : [];
  });
  const finite =
    strict || !particle ? new Set(known) : recognisable(known, infinitive.slice(particle.length));

  const tokens = tokenize(text);
  const found: TextRange[] = [];
  const range = (t: Token) => ({ start: t.start, end: t.end });
  let from = 0;
  tokens.forEach((t, i) => {
    if ([...joined].some((f) => isForm(t, f))) found.push(range(t));
    else if (!particle) return;
    // "…, wenn er anruft": a finite verb is only joined at the end of a clause, never at the start of a sentence.
    else if (t.text.startsWith(particle) && finite.has(t.text.slice(particle.length)))
      found.push(range(t));
    else if (t.text === particle && closesClause(text, tokens, i)) {
      for (let j = i - 1; j >= from; j--) {
        if (![...finite].some((f) => isForm(tokens[j]!, f))) continue;
        if (sameClause(text, tokens, j, i)) {
          found.push(range(tokens[j]!), range(t));
          from = i + 1;
        }
        break;
      }
    }
  });
  return found.sort((a, b) => a.start - b.start);
}

export interface ClozeWord {
  german: string;
  wordType: WordType;
  plural: string | null;
  infinitive: string | null;
  grammar: Record<string, unknown>;
}

/** What the dictionary knows about the word beyond the note itself. */
export interface DictionaryForms {
  forms: readonly string[];
  separable: boolean | null;
}

/**
 * The gaps a card for this word would get in a sentence. Only the word itself and forms from the note or the
 * dictionary count; an inflected form that neither of them has is not found, rather than guessed.
 */
export function findClozeGaps(
  sentence: string,
  word: ClozeWord,
  dictionary: DictionaryForms = { forms: [], separable: null },
): { gaps: TextRange[] } | { reason: ClozeReason } {
  if (word.wordType === 'sentence') return { reason: 'sentence_note' };
  const text = cleanText(sentence);
  const tokens = tokenize(text);
  const inflected = [...principalForms(word.grammar), ...dictionary.forms];

  let gaps: TextRange[] = [];
  if (word.wordType === 'verb') {
    const stated = word.grammar.separable;
    gaps = findSeparableVerb(
      text,
      {
        infinitive: word.infinitive ?? word.german,
        separable: typeof stated === 'boolean' ? stated : dictionary.separable,
        forms: inflected,
      },
      { strict: true },
    );
  }
  if (gaps.length === 0) {
    const isPhrase = word.wordType === 'phrase';
    const own = [word.german, word.plural, word.infinitive]
      .filter((f): f is string => Boolean(f))
      .map((f) => (isPhrase ? cleanText(f) : cleanForm(f)));
    const single = inflected.map(cleanForm).filter((f) => !f.includes(' '));
    const candidates = [...new Set([...own, ...single])]
      .map((f) => tokenize(f).map((t) => t.text))
      .filter((f) => f.length > 0)
      .sort((a, b) => b.length - a.length); // the longest match wins
    for (let i = 0; i < tokens.length; i++) {
      const hit = candidates.find((form) =>
        form.every((w, k) => {
          const t = tokens[i + k];
          if (!t || !isForm(t, w)) return false;
          return k === 0 || /^\s+$/.test(text.slice(tokens[i + k - 1]!.end, t.start));
        }),
      );
      if (!hit) continue;
      gaps.push({ start: tokens[i]!.start, end: tokens[i + hit.length - 1]!.end });
      i += hit.length - 1;
    }
  }
  if (gaps.length === 0) return { reason: 'word_not_found' };
  if (gaps.length > 3) return { reason: 'too_many_gaps' };
  const covered = (t: Token) => gaps.some((g) => g.start <= t.start && t.end <= g.end);
  if (tokens.every(covered)) return { reason: 'whole_sentence' };
  return { gaps };
}
