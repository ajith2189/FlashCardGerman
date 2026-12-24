import { and, asc, eq, inArray } from 'drizzle-orm';
import { cleanText, normalizeLemma, stripArticle } from '@gvs/shared';
import type { Article, DictionaryForms, WordType } from '@gvs/shared';
import type { Db } from '../../../db/client.js';
import type { note } from '../../../db/schema.js';
import { dictionaryEntry, dictionaryForm } from '../../../db/schema.js';

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export type NoteRow = typeof note.$inferSelect;
type EntryRow = typeof dictionaryEntry.$inferSelect;

const POS: Partial<Record<WordType, string[]>> = {
  noun: ['noun', 'name'],
  verb: ['verb'],
  adjective: ['adj'],
  adverb: ['adv'],
};

/** The lemma to look up: the infinitive of a verb without "sich", otherwise the word without its article. */
export function dictionaryLemma(n: Pick<NoteRow, 'german' | 'infinitive' | 'wordType'>): string {
  return n.wordType === 'verb'
    ? cleanText(n.infinitive ?? n.german).replace(/^sich\s+/i, '')
    : stripArticle(n.german);
}

/** Dictionary entries of exactly this word: "Essen" and "essen", or "der Band" and "das Band", are different words. */
export async function entriesOf(
  db: Db | Tx,
  n: Pick<NoteRow, 'german' | 'infinitive' | 'wordType' | 'article'>,
): Promise<EntryRow[]> {
  if (n.wordType === 'phrase' || n.wordType === 'sentence') return [];
  const lemma = dictionaryLemma(n);
  const pos = POS[n.wordType];
  const rows = await db
    .select()
    .from(dictionaryEntry)
    .where(
      and(
        eq(dictionaryEntry.lemmaNormalised, normalizeLemma(lemma)),
        ...(pos ? [inArray(dictionaryEntry.pos, pos)] : []),
      ),
    )
    .orderBy(asc(dictionaryEntry.id));
  const article: Article | null = n.article;
  return rows.filter((e) => e.lemma === lemma && (!article || !e.article || e.article === article));
}

export async function formsOf(db: Db | Tx, entries: readonly EntryRow[]) {
  if (entries.length === 0) return [];
  return db
    .select({ form: dictionaryForm.form, tags: dictionaryForm.tags })
    .from(dictionaryForm)
    .where(
      inArray(
        dictionaryForm.entryId,
        entries.map((e) => e.id),
      ),
    )
    .orderBy(asc(dictionaryForm.id));
}

export async function dictionaryFormsOf(db: Db | Tx, n: NoteRow): Promise<DictionaryForms> {
  const entries = await entriesOf(db, n);
  const forms = [
    ...entries.flatMap((e) => (e.forms as { form: string }[]).map((f) => f.form)),
    ...(await formsOf(db, entries)).map((f) => f.form),
  ];
  // Verbs like "umfahren" exist in both kinds; then the dictionary does not decide it.
  const kinds = new Set(entries.map((e) => e.separable).filter((s) => s !== null));
  return { forms, separable: kinds.size === 1 ? [...kinds][0]! : null };
}
