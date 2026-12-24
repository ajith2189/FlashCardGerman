/**
 * Read side of the lexicon: dictionary lookup and Tatoeba example search.
 * Rule: article, plural and verb forms are returned exactly as stored. Missing data stays null/empty and is listed
 * in `missing` (never guessed, never filled from another language rule).
 */
import { and, asc, eq, ilike, inArray, notInArray, sql } from 'drizzle-orm';
import { cleanText, normalizeLemma } from '@gvs/shared';
import type { Db } from '../../db/client.js';
import { dictionaryEntry, dictionaryForm, tatoebaAudio } from '../../db/schema.js';
import { escapeLike, pgArray } from './sql.js';
import { SOURCE_LICENCES, TATOEBA_SENTENCE_LICENCE } from './types.js';
import type { DictionarySource } from './types.js';
import type { EntrySense, PrincipalForm, PrincipalRole } from './kaikki.js';

type Article = 'der' | 'die' | 'das';
type EntryRow = typeof dictionaryEntry.$inferSelect;

export interface LookupEntry {
  id: string;
  lemma: string;
  pos: string;
  article: Article | null;
  plurals: string[];
  genitive: string[];
  /** The infinitive is the lemma of a verb entry; null for every other part of speech. */
  infinitive: string | null;
  principalParts: Partial<Record<PrincipalRole, string[]>>;
  glossesEn: string[];
  glossesDe: string[];
  senses: EntrySense[];
  ipa: string[];
  audioFiles: unknown[];
  separable: boolean | null;
  reflexive: boolean | null;
  auxiliary: string | null;
  source: {
    entryId: string;
    edition: DictionarySource;
    revision: string | null;
    url: string;
    licence: string;
    attribution: string;
  };
  match: {
    type: 'lemma' | 'form' | 'fuzzy';
    form: string | null;
    formTags: string[];
    similarity: number | null;
  };
  /** Article typed by the user ("das Brot"), if any, and whether the stored article agrees. */
  inputArticle: Article | null;
  articleMatchesInput: boolean | null;
  /** Facts the dictionary does not contain. They must be shown to the user, not filled in. */
  missing: string[];
}

export interface LookupResult {
  query: string;
  normalised: string;
  inputArticle: Article | null;
  entries: LookupEntry[];
}

export interface SentenceItem {
  sentenceId: number;
  german: string;
  english: string;
  englishId: number;
  author: string | null;
  englishAuthor: string | null;
  licence: string;
  sourceUrl: string;
  wordCount: number;
  matchedForm: string;
  /** True when a human recording exists for exactly this sentence (licence stored, empty-licence ones are never imported). */
  hasAudio: boolean;
  audio: {
    id: number;
    author: string;
    licence: string;
    ncLicence: boolean;
    attributionUrl: string | null;
  }[];
}

export interface SentenceResult {
  lemma: string;
  /** Surface forms that were searched for. */
  forms: string[];
  items: SentenceItem[];
  limit: number;
  offset: number;
  nextOffset: number | null;
}

const ARTICLE_RE = /^(der|die|das)\s+/i;
const MAX_ENTRIES = 20;

export function levenshtein(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(
        prev[j]! + 1,
        cur[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      cur[j] = v;
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length]!;
}

/** The first line that is a meaning. "As a copulative verb:" is only a heading for the lines below it. */
const meaning = (s: EntrySense) => s.glosses.filter((g) => !g.endsWith(':')).slice(0, 1);

const isLetters = (s: string) => /^\p{L}+$/u.test(s);

export function createLexiconService(db: Db) {
  let trigram: boolean | undefined;
  const hasTrigram = async () => {
    if (trigram === undefined) {
      const r = await db.execute(sql`select 1 from pg_extension where extname = 'pg_trgm'`);
      trigram = (r.rowCount ?? 0) > 0;
    }
    return trigram;
  };

  function toEntry(
    row: EntryRow,
    match: LookupEntry['match'],
    inputArticle: Article | null,
  ): LookupEntry {
    const forms = row.forms as PrincipalForm[];
    const parts: Partial<Record<PrincipalRole, string[]>> = {};
    for (const f of forms) (parts[f.role] ??= []).push(f.form);
    const senses = row.senses as EntrySense[];
    const german = row.source === 'de-wiktionary';
    const glossesEn = [
      ...new Set(senses.flatMap((s) => (german ? (s.translations ?? []) : meaning(s)))),
    ].slice(0, 12);
    const glossesDe = german ? [...new Set(senses.flatMap(meaning))].slice(0, 12) : [];
    const missing: string[] = [];
    if (row.pos === 'noun') {
      if (!row.article) missing.push('article');
      if (row.plurals.length === 0) missing.push('plural');
      if (!parts.genitive) missing.push('genitive');
    }
    if (row.pos === 'verb') {
      if (!row.auxiliary) missing.push('auxiliary');
      if (!parts.participle2) missing.push('participle2');
      if (!parts.preterite) missing.push('preterite');
      if (!parts.present3sg) missing.push('present3sg');
    }
    if (glossesEn.length === 0) missing.push('english');
    const src = SOURCE_LICENCES[row.source as DictionarySource];
    return {
      id: row.id,
      lemma: row.lemma,
      pos: row.pos,
      article: row.article,
      plurals: row.plurals,
      genitive: parts.genitive ?? [],
      infinitive: row.pos === 'verb' ? row.lemma : null,
      principalParts: parts,
      glossesEn,
      glossesDe,
      senses,
      ipa: row.ipa,
      audioFiles: row.audioFiles,
      separable: row.separable,
      reflexive: row.reflexive,
      auxiliary: row.auxiliary,
      source: {
        entryId: row.id,
        edition: row.source as DictionarySource,
        revision: row.sourceRevision,
        url: `${src?.urlBase ?? ''}${encodeURIComponent(row.lemma)}`,
        licence: src?.licence ?? 'CC BY-SA 4.0',
        attribution: src?.attribution ?? 'Wiktionary contributors, CC BY-SA 4.0',
      },
      match,
      inputArticle,
      articleMatchesInput:
        inputArticle && row.pos === 'noun' && row.article ? row.article === inputArticle : null,
      missing,
    };
  }

  /** Best reading first: the article that was typed, then the same capitals, then ordinary words before surnames. */
  const sortEntries = (
    rows: EntryRow[],
    typed: { word: string; article: Article | null },
    written: (r: EntryRow) => string = (r) => r.lemma,
  ) => {
    const rank = (r: EntryRow) =>
      (typed.article && !(r.pos === 'noun' && r.article === typed.article) ? 4 : 0) +
      (written(r) === typed.word ? 0 : 2) +
      (r.pos === 'name' ? 1 : 0);
    return [...rows].sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (a.source === b.source ? 0 : a.source === 'en-wiktionary' ? -1 : 1) ||
        a.pos.localeCompare(b.pos) ||
        a.lemma.localeCompare(b.lemma, 'de') ||
        a.id.localeCompare(b.id),
    );
  };

  return {
    async lookup(rawQuery: string): Promise<LookupResult> {
      const query = cleanText(rawQuery);
      const m = ARTICLE_RE.exec(query);
      const inputArticle = m ? (m[1]!.toLowerCase() as Article) : null;
      const typed = { word: m ? query.slice(m[0].length) : query, article: inputArticle };
      const normalised = normalizeLemma(query);
      const empty = { query, normalised, inputArticle, entries: [] as LookupEntry[] };
      if (!normalised) return empty;

      const exact = await db
        .select()
        .from(dictionaryEntry)
        .where(eq(dictionaryEntry.lemmaNormalised, normalised))
        .limit(MAX_ENTRIES);
      if (exact.length > 0) {
        return {
          ...empty,
          entries: sortEntries(exact, typed).map((r) =>
            toEntry(r, { type: 'lemma', form: null, formTags: [], similarity: null }, inputArticle),
          ),
        };
      }

      const viaForm = await db
        .select({ entry: dictionaryEntry, form: dictionaryForm.form, tags: dictionaryForm.tags })
        .from(dictionaryForm)
        .innerJoin(dictionaryEntry, eq(dictionaryEntry.id, dictionaryForm.entryId))
        .where(eq(dictionaryForm.formNormalised, normalised))
        .limit(MAX_ENTRIES * 2);
      if (viaForm.length > 0) {
        const byId = new Map(viaForm.map((r) => [r.entry.id, r]));
        const rows = sortEntries(
          [...byId.values()].map((r) => r.entry),
          typed,
          (r) => byId.get(r.id)!.form,
        ).slice(0, MAX_ENTRIES);
        return {
          ...empty,
          entries: rows.map((r) => {
            const hit = byId.get(r.id)!;
            return toEntry(
              r,
              { type: 'form', form: hit.form, formTags: hit.tags, similarity: null },
              inputArticle,
            );
          }),
        };
      }

      if (normalised.length < 3) return empty;
      const fuzzy = await this.fuzzy(normalised);
      return {
        ...empty,
        entries: fuzzy.map((f) =>
          toEntry(
            f.row,
            { type: 'fuzzy', form: null, formTags: [], similarity: f.similarity },
            inputArticle,
          ),
        ),
      };
    },

    /** Fuzzy fallback: pg_trgm similarity when the extension exists, otherwise a bounded edit distance. */
    async fuzzy(normalised: string): Promise<{ row: EntryRow; similarity: number }[]> {
      if (await hasTrigram()) {
        const res = await db.execute<{ id: string; sim: number }>(sql`
          select id, similarity(lemma_normalised, ${normalised}) as sim
          from dictionary_entry
          where lemma_normalised % ${normalised}
          order by sim desc, lemma_normalised
          limit 8
        `);
        const ids = res.rows.map((r) => r.id);
        if (ids.length === 0) return [];
        const rows = await db
          .select()
          .from(dictionaryEntry)
          .where(inArray(dictionaryEntry.id, ids));
        const sim = new Map(res.rows.map((r) => [r.id, Number(r.sim)]));
        return rows
          .map((row) => ({ row, similarity: sim.get(row.id) ?? 0 }))
          .sort((a, b) => b.similarity - a.similarity);
      }
      const maxDist = normalised.length >= 7 ? 2 : 1;
      const first = normalised.slice(0, 1);
      const candidates = await db
        .select()
        .from(dictionaryEntry)
        .where(
          and(
            ilike(dictionaryEntry.lemmaNormalised, `${escapeLike(first)}%`),
            sql`char_length(${dictionaryEntry.lemmaNormalised}) between ${normalised.length - maxDist} and ${normalised.length + maxDist}`,
          ),
        )
        .orderBy(asc(dictionaryEntry.lemmaNormalised))
        .limit(5000);
      return candidates
        .map((row) => ({ row, d: levenshtein(row.lemmaNormalised, normalised, maxDist) }))
        .filter((c) => c.d <= maxDist)
        .sort((a, b) => a.d - b.d)
        .slice(0, 8)
        .map((c) => ({
          row: c.row,
          similarity: Math.round((1 - c.d / Math.max(normalised.length, 1)) * 100) / 100,
        }));
    },

    async sentences(params: {
      lemma: string;
      /** Only the forms of these entries: "Geh!" is an example of "gehen", not of "das Gehen". */
      entryIds?: string[];
      limit?: number;
      offset?: number;
    }): Promise<SentenceResult> {
      const limit = Math.min(Math.max(params.limit ?? 10, 1), 50);
      const offset = Math.max(params.offset ?? 0, 0);
      const lemma = cleanText(params.lemma);
      const normalised = normalizeLemma(lemma);
      const result: SentenceResult = {
        lemma,
        forms: [],
        items: [],
        limit,
        offset,
        nextOffset: null,
      };
      if (!normalised) return result;

      // Surface forms: the lemma(s) and every known inflected form.
      let entries = await db
        .select({ id: dictionaryEntry.id, lemma: dictionaryEntry.lemma, pos: dictionaryEntry.pos })
        .from(dictionaryEntry)
        .where(
          params.entryIds
            ? inArray(dictionaryEntry.id, params.entryIds)
            : eq(dictionaryEntry.lemmaNormalised, normalised),
        );
      if (entries.length === 0) {
        entries = await db
          .selectDistinct({
            id: dictionaryEntry.id,
            lemma: dictionaryEntry.lemma,
            pos: dictionaryEntry.pos,
          })
          .from(dictionaryForm)
          .innerJoin(dictionaryEntry, eq(dictionaryEntry.id, dictionaryForm.entryId))
          .where(eq(dictionaryForm.formNormalised, normalised))
          .limit(10);
      }
      const surfaces = new Set<string>([lemma.replace(ARTICLE_RE, '')]);
      for (const e of entries) surfaces.add(e.lemma);
      if (entries.length > 0) {
        const formRows = await db
          .select({ form: dictionaryForm.form })
          .from(dictionaryForm)
          .where(
            inArray(
              dictionaryForm.entryId,
              entries.map((e) => e.id),
            ),
          )
          .limit(300);
        for (const f of formRows) surfaces.add(f.form);
      }
      const nounOnly = entries.length > 0 && entries.every((e) => e.pos === 'noun');
      // "Gehen wir?" is not an example of "das Gehen": the first word of a sentence always has a capital.
      const alsoOtherWord =
        nounOnly &&
        params.entryIds !== undefined &&
        (
          await db
            .select({ id: dictionaryEntry.id })
            .from(dictionaryEntry)
            .where(
              and(
                eq(dictionaryEntry.lemmaNormalised, normalised),
                notInArray(dictionaryEntry.pos, ['noun', 'name']),
              ),
            )
            .limit(1)
        ).length > 0;
      const list = [...surfaces].slice(0, 200);
      result.forms = list;

      const lower = (s: string) => s.toLocaleLowerCase('de');
      const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const alternatives = [...list]
        .sort((a, b) => b.length - a.length)
        .map((s) => escRe(nounOnly ? s : lower(s)));
      const whole = new RegExp(
        `${alsoOtherWord ? '(?<=[\\p{L}\\p{N},;] )' : '(?<![\\p{L}\\p{N}])'}(${alternatives.join('|')})(?![\\p{L}\\p{N}])`,
        nounOnly ? 'u' : 'iu',
      );

      // Database prefilter. Full-text (GIN index) when no token is a stop word, otherwise ILIKE.
      const tokens = [...new Set(list.filter(isLetters))];
      let prefilter = sql`false`;
      if (tokens.length > 0) {
        const tsq = tokens.join(' | ');
        const check = await db.execute<{ n: number }>(
          sql`select numnode(to_tsquery('german', ${tsq})) as n`,
        );
        const full = Number(check.rows[0]?.n) === tokens.length * 2 - 1;
        prefilter = full
          ? sql`to_tsvector('german', s.text) @@ to_tsquery('german', ${tsq})`
          : sql`s.text ilike any(${pgArray(
              list.slice(0, 60).map((t) => `%${escapeLike(t)}%`),
              'text',
            )})`;
      } else if (list.length > 0) {
        prefilter = sql`s.text ilike any(${pgArray(
          list.slice(0, 60).map((t) => `%${escapeLike(t)}%`),
          'text',
        )})`;
      }

      const CHUNK = 200;
      const MAX_CHUNKS = 25;
      const found: { row: Record<string, unknown>; matched: string }[] = [];
      for (let c = 0; c < MAX_CHUNKS && found.length < offset + limit + 1; c++) {
        const res = await db.execute<Record<string, unknown>>(sql`
          select s.id, s.text, s.author, s.word_count,
                 t.id as eng_id, t.text as eng_text, t.author as eng_author,
                 exists (select 1 from tatoeba_audio a where a.sentence_id = s.id) as has_audio
          from tatoeba_sentence s
          join lateral (
            select id, text, author from tatoeba_translation where sentence_id = s.id order by id limit 1
          ) t on true
          where ${prefilter}
          order by s.word_count asc, has_audio desc, s.id asc
          limit ${CHUNK} offset ${c * CHUNK}
        `);
        for (const row of res.rows) {
          const mm = whole.exec(String(row.text));
          if (mm) found.push({ row, matched: mm[1]! });
        }
        if (res.rows.length < CHUNK) break;
      }

      const page = found.slice(offset, offset + limit);
      result.nextOffset = found.length > offset + limit ? offset + limit : null;
      const audioRows =
        page.length > 0
          ? await db
              .select()
              .from(tatoebaAudio)
              .where(
                inArray(
                  tatoebaAudio.sentenceId,
                  page.map((p) => Number(p.row.id)),
                ),
              )
          : [];
      result.items = page.map(({ row, matched }) => {
        const id = Number(row.id);
        const audio = audioRows
          .filter((a) => a.sentenceId === id)
          .map((a) => ({
            id: a.id,
            author: a.author,
            licence: a.licence,
            ncLicence: a.ncLicence,
            attributionUrl: a.attributionUrl,
          }));
        return {
          sentenceId: id,
          german: String(row.text),
          english: String(row.eng_text),
          englishId: Number(row.eng_id),
          author: (row.author as string | null) ?? null,
          englishAuthor: (row.eng_author as string | null) ?? null,
          licence: TATOEBA_SENTENCE_LICENCE,
          sourceUrl: `https://tatoeba.org/en/sentences/show/${id}`,
          wordCount: Number(row.word_count),
          matchedForm: matched,
          hasAudio: audio.length > 0,
          audio,
        };
      });
      return result;
    },
  };
}

export type LexiconService = ReturnType<typeof createLexiconService>;
