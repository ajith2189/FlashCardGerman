import type { Conjugation } from '@gvs/shared';
import type { Db } from '../../../db/client.js';
import { note } from '../../../db/schema.js';
import { notFound } from '../../../lib/errors.js';
import type { PrincipalForm, PrincipalRole } from '../../lexicon/kaikki.js';
import { SOURCE_LICENCES, type DictionarySource } from '../../lexicon/types.js';
import { ownNote } from './cloze.js';
import { dictionaryLemma, entriesOf, formsOf } from './dictionary.js';

const PERSONS = ['first-person', 'second-person', 'third-person'];
const NUMBERS = ['singular', 'plural'];
/** Cells that are always the same word in German, by tense (index: 0-2 singular, 3-5 plural). */
const TWINS = {
  present: [[3, 5]],
  preterite: [
    [0, 2],
    [3, 5],
  ],
};
type Tense = keyof typeof TWINS;
/** Not the plain form of a main clause. */
const SKIP = [
  'subordinate-clause',
  'multiword-construction',
  'perfect',
  'pluperfect',
  'future',
  'future-i',
  'future-ii',
  'passive',
  'participle',
  'archaic',
  'obsolete',
  'dated',
  'colloquial',
  'nonstandard',
  'regional',
  'dialectal',
];

interface TaggedForm {
  form: string;
  tags: string[];
}

/**
 * Puts the forms of one tense into the six cells. The importer merges the tags of equal forms ("geht" is third person
 * singular and second person plural), so the tags alone can allow more cells than the dictionary meant. A form is only
 * entered where its tags leave no other reading; cells that stay open are missing.
 */
export function tenseCells(
  forms: readonly TaggedForm[],
  tense: Tense,
  known: ReadonlyMap<number, string> = new Map(),
): (string | null)[] {
  const cells = Array.from({ length: 6 }, (): string[] => []);
  for (const [i, form] of known) cells[i]!.push(form);

  const readings = forms.flatMap(({ form, tags }) => {
    const has = (t: string) => tags.includes(t);
    const present = has('present');
    const preterite = has('preterite') || has('past');
    if (!(tense === 'present' ? present : preterite) || SKIP.some(has)) return [];
    const persons = [0, 1, 2].filter((p) => has(PERSONS[p]!));
    const numbers = [0, 1].filter((n) => has(NUMBERS[n]!));
    const all = numbers.flatMap((n) => persons.map((p) => n * 3 + p));
    if (all.length === 0) return [];
    return [
      {
        form,
        persons,
        numbers,
        // Tags may also stem from the other tense or the subjunctive: then only one of the cells is certain.
        mixed: (present && preterite) || tags.some((t) => t.startsWith('subjunctive')),
        // "geh!" is never the form for "du".
        open: has('imperative') && persons.length > 1 ? all.filter((c) => c !== 1) : all,
      },
    ];
  });

  const taken = (cell: number, form: string) =>
    cells[cell]!.length > 0 && !cells[cell]!.includes(form);
  for (let changed = true; changed;) {
    changed = false;
    for (const r of readings) {
      const twin = (c: number) => TWINS[tense].find((t) => t.includes(c))?.find((o) => o !== c);
      const single = r.persons.length === 1 || r.numbers.length === 1;
      let certain: number[];
      if (single && !r.mixed) certain = r.open;
      else {
        const free = r.open.filter((c) => {
          const other = twin(c);
          return !taken(c, r.form) && (other === undefined || r.open.includes(other));
        });
        const oneReading = free.length === 1 || (free.length === 2 && twin(free[0]!) === free[1]);
        const onlyOneFor = (c: number) =>
          free.filter((o) => o % 3 === c % 3).length === 1 ||
          free.filter((o) => o < 3 === c < 3).length === 1;
        certain = oneReading ? free : r.mixed ? [] : free.filter(onlyOneFor);
      }
      for (const c of certain)
        if (!cells[c]!.includes(r.form)) {
          cells[c]!.push(r.form);
          changed = true;
        }
    }
  }
  return cells.map((c) => (c.length > 0 ? c.join(' / ') : null));
}

export function createConjugationService(db: Db) {
  return {
    async get(userId: string, noteId: string): Promise<Conjugation> {
      const [n] = await db.select().from(note).where(ownNote(userId, noteId));
      if (!n) throw notFound('Note');
      if (n.wordType !== 'verb') return { infinitive: null, reason: 'not_a_verb', table: null };

      // Several verbs can share a spelling: prefer the kind and the edition the note was made from.
      const { separable, dictionaryEdition } = n.grammar;
      const entries = await entriesOf(db, n);
      const score = (e: (typeof entries)[number]) =>
        (typeof separable === 'boolean' && e.separable === separable ? 4 : 0) +
        (e.source === dictionaryEdition ? 2 : 0) +
        (e.source === 'en-wiktionary' ? 1 : 0);
      const entry = [...entries].sort((a, b) => score(b) - score(a))[0];
      if (!entry)
        return { infinitive: dictionaryLemma(n), reason: 'not_in_dictionary', table: null };

      const principal = entry.forms as PrincipalForm[];
      const byRole = (role: PrincipalRole, skip: string[] = []) =>
        [
          ...new Set(
            principal
              .filter((f) => f.role === role && !f.tags.some((t) => skip.includes(t)))
              .map((f) => f.form),
          ),
        ].join(' / ') || null;
      const present3sg = byRole('present3sg', [...SKIP, 'subjunctive-i']);
      const forms = await formsOf(db, [entry]);
      const source = entry.source as DictionarySource;
      return {
        infinitive: entry.lemma,
        reason: null,
        table: {
          present: tenseCells(forms, 'present', new Map(present3sg ? [[2, present3sg]] : [])),
          preterite: tenseCells(forms, 'preterite'),
          past: byRole('preterite', [...SKIP, 'subjunctive-ii']),
          participle: byRole('participle2'),
          auxiliary: entry.auxiliary?.split(',').join(' / ') ?? null,
          infinitiveZu: byRole('infinitive-zu'),
          separable: entry.separable,
          source: {
            name: source === 'de-wiktionary' ? 'Wiktionary (German)' : 'Wiktionary (English)',
            url: SOURCE_LICENCES[source].urlBase + encodeURIComponent(entry.lemma),
            licence: SOURCE_LICENCES[source].licence,
            attribution: SOURCE_LICENCES[source].attribution,
          },
        },
      };
    },
  };
}
