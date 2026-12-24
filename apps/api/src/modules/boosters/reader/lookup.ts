/** Batched, indexed dictionary reads shared by the text reader and the word families. Never one query per word. */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { knownWordOf, normalizeLemma } from '@gvs/shared';
import type { Article, KnownWord, WordType } from '@gvs/shared';
import type { Db } from '../../../db/client.js';
import { note } from '../../../db/schema.js';
import { wordTypeFromPos } from '../../generation/service.js';

/** One array parameter instead of one parameter per value. */
export const textArray = (values: Iterable<string>) =>
  sql`${sql.param([...new Set(values)])}::text[]`;

/** Entries that are not words of their own. */
const NOT_WORDS = [
  'character',
  'symbol',
  'punct',
  'prefix',
  'suffix',
  'infix',
  'interfix',
  'circumfix',
  'affix',
  'combining_form',
  'romanization',
];
const isWord = sql`not (e.pos = any(${textArray(NOT_WORDS)}))`;

export interface EntryFacts {
  entryId: string;
  lemma: string;
  normalised: string;
  wordType: WordType;
  article: Article | null;
  source: string;
  separable: boolean | null;
}
interface FactsRow extends Record<string, unknown> {
  id: string;
  lemma: string;
  norm: string;
  pos: string;
  article: Article | null;
  source: string;
  separable: boolean | null;
}
const columns = sql.raw(
  'e.id, e.lemma, e.lemma_normalised as norm, e.pos, e.article, e.source, e.separable',
);
const toFacts = (r: FactsRow): EntryFacts => ({
  entryId: r.id,
  lemma: r.lemma,
  normalised: r.norm,
  wordType: wordTypeFromPos(r.pos),
  article: r.article,
  source: r.source,
  separable: r.separable,
});

export async function hasDictionary(db: Db): Promise<boolean> {
  const r = await db.execute<{ found: boolean }>(
    sql`select exists (select 1 from dictionary_entry) as found`,
  );
  return r.rows[0]!.found;
}

export async function entriesByLemma(db: Db, normalised: Iterable<string>): Promise<EntryFacts[]> {
  const r = await db.execute<FactsRow>(sql`
    select ${columns} from dictionary_entry e
    where e.lemma_normalised = any(${textArray(normalised)}) and ${isWord}`);
  return r.rows.map(toFacts);
}

export interface FormHit extends EntryFacts {
  /** Normalised inflected form that led to the entry. */
  form: string;
  tags: string[];
}
export async function entriesByForm(db: Db, normalised: Iterable<string>): Promise<FormHit[]> {
  const r = await db.execute<FactsRow & { form: string; tags: string[] }>(sql`
    select ${columns}, f.form_normalised as form, f.tags
    from dictionary_form f join dictionary_entry e on e.id = f.entry_id
    where f.form_normalised = any(${textArray(normalised)}) and ${isWord}`);
  return r.rows.map((row) => ({ ...toFacts(row), form: row.form, tags: row.tags }));
}

/** Best rank per lemma. Several lists can be imported; the most frequent position counts. */
export async function ranksOf(db: Db, normalised: Iterable<string>): Promise<Map<string, number>> {
  const r = await db.execute<{ lemma: string; rank: number }>(sql`
    select lemma_normalised as lemma, min(rank)::int as rank from word_frequency
    where lemma_normalised = any(${textArray(normalised)}) group by lemma_normalised`);
  return new Map(r.rows.map((row) => [row.lemma, row.rank]));
}

export interface OwnWord extends KnownWord {
  noteId: string;
}
/** The words in this user's own decks. Nobody else's, not even from decks shared with the user. */
export async function ownWords(db: Db, userId: string): Promise<OwnWord[]> {
  const rows = await db
    .select({
      id: note.id,
      german: note.german,
      wordType: note.wordType,
      article: note.article,
      plural: note.plural,
      infinitive: note.infinitive,
      principalParts: sql<unknown>`${note.grammar} -> 'principalParts'`,
    })
    .from(note)
    .where(and(eq(note.ownerId, userId), isNull(note.deletedAt)));
  return rows.flatMap((r) => {
    const known = knownWordOf({ ...r, grammar: { principalParts: r.principalParts } });
    return known ? [{ ...known, noteId: r.id }] : [];
  });
}

/** Own words by lemma, for quick matching. */
export function byLemma(words: OwnWord[]): Map<string, OwnWord[]> {
  const map = new Map<string, OwnWord[]>();
  for (const w of words) {
    const list = map.get(w.lemma);
    if (list) list.push(w);
    else map.set(w.lemma, [w]);
  }
  return map;
}
export const lemmaKey = (lemma: string) => normalizeLemma(lemma).replace(/^sich /, '');
