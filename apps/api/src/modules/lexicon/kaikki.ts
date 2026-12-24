/**
 * kaikki.org / wiktextract JSONL importer (English and German Wiktionary editions, German entries only).
 * Everything stored is taken from the data as it is: a missing article, plural or form stays missing (never guessed).
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { inArray, sql } from 'drizzle-orm';
import { cleanText, normalizeLemma } from '@gvs/shared';
import type { Db } from '../../db/client.js';
import { dictionaryEntry, dictionaryForm } from '../../db/schema.js';
import { toLines } from './lines.js';
import type { LineSource } from './lines.js';
import { pgArray } from './sql.js';
import type { DictionarySource, ImportOptions } from './types.js';

export type KaikkiEdition = 'en' | 'de';
export const editionSource = (e: KaikkiEdition): DictionarySource =>
  e === 'en' ? 'en-wiktionary' : 'de-wiktionary';

type Article = 'der' | 'die' | 'das';

interface RawForm {
  form?: unknown;
  tags?: unknown;
  source?: unknown;
}
interface RawSense {
  glosses?: unknown;
  tags?: unknown;
  form_of?: unknown;
  alt_of?: unknown;
  sense_index?: unknown;
}
interface RawSound {
  ipa?: unknown;
  audio?: unknown;
  ogg_url?: unknown;
  mp3_url?: unknown;
  tags?: unknown;
}
interface RawTranslation {
  lang_code?: unknown;
  word?: unknown;
  sense_index?: unknown;
}
interface RawEntry {
  word?: unknown;
  pos?: unknown;
  lang_code?: unknown;
  forms?: unknown;
  senses?: unknown;
  sounds?: unknown;
  tags?: unknown;
  raw_tags?: unknown;
  categories?: unknown;
  etymology_number?: unknown;
  translations?: unknown;
}

export type PrincipalRole =
  | 'plural'
  | 'genitive'
  | 'preterite'
  | 'participle2'
  | 'present3sg'
  | 'comparative'
  | 'superlative'
  | 'positive'
  | 'infinitive-zu';

export interface PrincipalForm {
  form: string;
  tags: string[];
  role: PrincipalRole;
}

export interface EntrySense {
  glosses: string[];
  tags: string[];
  /** English translations (German edition only; taken from the entry's `translations` list). */
  translations?: string[];
}

export interface ParsedEntry {
  id: string;
  lemma: string;
  lemmaNormalised: string;
  pos: string;
  article: Article | null;
  plurals: string[];
  forms: PrincipalForm[];
  ipa: string[];
  audioFiles: { file: string; ogg: string | null; mp3: string | null; tags: string[] }[];
  senses: EntrySense[];
  separable: boolean | null;
  reflexive: boolean | null;
  auxiliary: string | null;
  source: DictionarySource;
}

export interface ParsedForm {
  form: string;
  formNormalised: string;
  tags: string[];
}

export interface FormOfLink {
  form: string;
  target: string;
  pos: string;
  tags: string[];
}

export type ParseResult =
  | { kind: 'entry'; entry: ParsedEntry; forms: ParsedForm[] }
  | { kind: 'form_of'; links: FormOfLink[] }
  | { kind: 'skip'; reason: 'other_language' | 'no_word' }
  | { kind: 'malformed' };

const GENDER_TAG: Record<string, Article> = { masculine: 'der', feminine: 'die', neuter: 'das' };
const CASE_TAGS = new Set(['genitive', 'dative', 'accusative']);
const PERSON_TAGS = new Set(['first-person', 'second-person', 'third-person']);
const META_FORM_TAGS = new Set([
  'table-tags',
  'inflection-template',
  'class',
  'romanization',
  'canonical',
  'error-unrecognized-form',
]);
const MAX_FORMS_PER_ENTRY = 400;
const MAX_SENSES = 15;

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
const objects = <T>(v: unknown): T[] =>
  Array.isArray(v) ? v.filter((x): x is T => typeof x === 'object' && x !== null) : [];
const uniq = <T>(a: T[]) => [...new Set(a)];

/** Deterministic id so that re-importing the same entry updates the same row (idempotent, resumable). */
export function entryId(parts: (string | number | null)[]): string {
  const h = createHash('sha1').update(parts.join('\u0000')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function genderOf(raw: RawEntry, senses: RawSense[]): Article | null {
  const sets: string[][] = [
    strings(raw.tags),
    senses.flatMap((s) => strings(s.tags)),
    strings(raw.categories).flatMap((c) => {
      const m = /\b(masculine|feminine|neuter)\b/.exec(c);
      return m ? [m[1]!] : [];
    }),
  ];
  for (const tags of sets) {
    const genders = uniq(tags.map((t) => GENDER_TAG[t]).filter((g): g is Article => !!g));
    // Several genders in one entry (e.g. "der/das") are ambiguous: leave the article empty, never pick one.
    if (genders.length === 1) return genders[0]!;
    if (genders.length > 1) return null;
  }
  return null;
}

function roleOf(tags: string[], isNoun: boolean): PrincipalRole | null {
  const t = new Set(tags);
  if (t.has('participle-2') || (t.has('participle') && t.has('past'))) return 'participle2';
  if (isNoun && t.has('plural') && ![...CASE_TAGS].some((c) => t.has(c))) return 'plural';
  if (isNoun && t.has('genitive') && !t.has('plural')) return 'genitive';
  if (isNoun || t.has(UNCLEAR_PERSON)) return null;
  // "anruft" is the word order of a subordinate clause, "besserer" an inflected comparative.
  if (t.has('subordinate-clause') || t.has('nominative') || [...CASE_TAGS].some((c) => t.has(c)))
    return null;
  if (tags.some((x) => x.startsWith('subjunctive')) && !t.has('indicative')) return null;
  if (t.has('past') && ![...PERSON_TAGS].some((p) => t.has(p)) && !t.has('participle'))
    return 'preterite';
  if (t.has('present') && t.has('singular') && t.has('third-person')) return 'present3sg';
  if (t.has('comparative')) return 'comparative';
  if (t.has('superlative')) return 'superlative';
  if (t.has('positive')) return 'positive';
  if (t.has('infinitive-zu')) return 'infinitive-zu';
  return null;
}

/** At least one of these says that a form is the same word, only inflected. */
const INFLECTION_TAGS = new Set([
  ...['nominative', 'genitive', 'dative', 'accusative', 'singular', 'plural'],
  ...['first-person', 'second-person', 'third-person', 'indicative', 'imperative', 'infinitive'],
  ...['present', 'past', 'preterite', 'perfect', 'participle', 'participle-2', 'infinitive-zu'],
  ...['subjunctive', 'subjunctive-i', 'subjunctive-ii', 'gerund'],
  ...['positive', 'comparative', 'superlative', 'predicative'],
]);
/** Our own tag: a personal form whose mood is not in the data. It is good for finding the word, not for a verb table. */
const UNCLEAR_PERSON = 'unclear-person';
const PERSONS: Record<string, string[]> = {
  ich: ['first-person', 'singular'],
  du: ['second-person', 'singular'],
  'er/sie/es': ['third-person', 'singular'],
  wir: ['first-person', 'plural'],
  ihr: ['second-person', 'plural'],
  sie: ['third-person', 'plural'],
};
/** The table of "ihr" also lists "dich" and "es". Pages such as "euch" say themselves whose form they are. */
const PERSONAL_PRONOUNS = new Set(
  'ich du er sie es wir ihr Sie mich dich sich uns euch mir dir ihm ihn ihnen Ihnen meiner deiner seiner ihrer'.split(
    ' ',
  ),
);

/**
 * The tables contain more than forms: abbreviations, the male or female counterpart ("Bruder" for "Schwester"),
 * whole phrases ("wir würden gegangen sein") and forms written with a pronoun or an article ("ich gehe", "die Bands").
 * Returns the bare form of this word, or null.
 */
export function cleanForm(
  lemma: string,
  pos: string,
  raw: { form: string; tags: string[] },
): { form: string; tags: string[] } | null {
  let tags = raw.tags;
  if (!tags.some((t) => INFLECTION_TAGS.has(t)) || tags.includes('abbreviation')) return null;
  if (pos === 'pron' && PERSONAL_PRONOUNS.has(lemma)) return null;
  let form = raw.form;
  if (lemma.includes(' ')) return { form, tags };
  if (pos === 'verb') {
    if (tags.includes('honorific')) return null; // "gehen Sie!"
    form = form.replace(/\s*!$/, '');
    const pronoun = /^(ich|du|er\/sie\/es|wir|ihr|sie)\s+/.exec(form);
    if (pronoun) {
      form = form.slice(pronoun[0].length);
      // Some tables do not say which column is the indicative ("er freut") and which the subjunctive ("er freue").
      tags = tags.includes('indicative')
        ? uniq([...tags, ...PERSONS[pronoun[1]!]!])
        : [...tags, UNCLEAR_PERSON];
    }
    if (/^\p{Lu}/u.test(form)) return null; // a heading of the table
    const words = form.split(' ').filter((w) => !/^(mich|dich|sich|uns|euch)$/.test(w));
    form = words.join(' ');
    // Two words are one form only if the second is the separated prefix: "rufe an".
    const separated = words.length === 2 && lemma.length > words[1]!.length + 2;
    if (words.length > 1 && !(separated && lemma.startsWith(words[1]!))) return null;
  } else {
    form = form.replace(/^(?:d(?:er|ie|as|en|em|es)|(?:k?ein)(?:e[rnms]?)?)\s+/, '');
    if (/\s/.test(form) && !/^am \S+$/.test(form)) return null;
  }
  return form ? { form, tags } : null;
}

/** "call , to call up , to phone" and "call ( on )" are lists and spacing left over from the page. */
export function cleanTranslation(word: string, pos: string): string[] {
  const text = cleanText(word).replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
  return (/\s,/.test(text) ? text.split(/\s*,\s+/) : [text])
    .map((w) => (pos === 'verb' ? w.replace(/^to\s+/, '') : w).trim())
    .filter(Boolean);
}

export function parseKaikkiLine(line: string, edition: KaikkiEdition): ParseResult {
  const trimmed = line.trim();
  if (!trimmed) return { kind: 'skip', reason: 'no_word' };
  let raw: RawEntry;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
      return { kind: 'malformed' };
    raw = parsed as RawEntry;
  } catch {
    return { kind: 'malformed' };
  }
  if (raw.lang_code !== 'de') return { kind: 'skip', reason: 'other_language' };
  if (typeof raw.word !== 'string' || typeof raw.pos !== 'string')
    return { kind: 'skip', reason: 'no_word' };
  const lemma = cleanText(raw.word);
  const pos = raw.pos;
  if (!lemma) return { kind: 'skip', reason: 'no_word' };
  const source = editionSource(edition);
  const senses = objects<RawSense>(raw.senses);

  // Inflected-form entries ("ging" is a form of "gehen"): they feed dictionary_form, not dictionary_entry.
  const formOfTargets = senses.flatMap((s) =>
    [...objects<{ word?: unknown }>(s.form_of), ...altOf(s)]
      .map((f) => (typeof f.word === 'string' ? cleanText(f.word) : ''))
      .filter(Boolean),
  );
  const allSensesAreFormOf =
    senses.length > 0 && senses.every((s) => objects(s.form_of).length > 0 || altOf(s).length > 0);
  if (allSensesAreFormOf || (strings(raw.tags).includes('form-of') && formOfTargets.length > 0)) {
    const tags = uniq([...strings(raw.tags), ...senses.flatMap((s) => strings(s.tags))]).filter(
      (t) => t !== 'form-of',
    );
    return {
      kind: 'form_of',
      links: uniq(formOfTargets).map((target) => ({ form: lemma, target, pos, tags })),
    };
  }

  // ---- forms ---------------------------------------------------------------------------------------------
  const rawForms = objects<RawForm>(raw.forms)
    .map((f) => ({
      form: typeof f.form === 'string' ? cleanText(f.form) : '',
      tags: strings(f.tags),
    }))
    .filter((f) => f.form && f.form !== '-' && f.form !== '—' && f.form !== '–');
  const isAuxiliary = (f: { tags: string[] }) =>
    f.tags.includes('auxiliary') || f.tags.includes('auxiliary verb');
  const auxiliaries = uniq(rawForms.filter(isAuxiliary).map((f) => f.form)).filter(
    (a) => a === 'haben' || a === 'sein',
  );
  const usable = rawForms
    .filter((f) => !f.tags.some((t) => META_FORM_TAGS.has(t)) && !isAuxiliary(f))
    .flatMap((f) => cleanForm(lemma, pos, f) ?? []);

  const formMap = new Map<string, ParsedForm>();
  for (const f of usable) {
    const text = f.tags.includes('superlative') ? f.form.replace(/^am\s+/i, '') : f.form;
    const norm = normalizeLemma(text);
    // "wir gehen" equals the infinitive, but it is a real form for the verb table.
    const personal = f.tags.some((t) => PERSON_TAGS.has(t));
    if (
      !norm ||
      (norm === normalizeLemma(lemma) && !personal) ||
      formMap.size >= MAX_FORMS_PER_ENTRY
    )
      continue;
    const existing = formMap.get(norm);
    if (existing) existing.tags = uniq([...existing.tags, ...f.tags]);
    else formMap.set(norm, { form: text, formNormalised: norm, tags: uniq(f.tags) });
  }

  const isNoun = pos === 'noun' || pos === 'name';
  const principal: PrincipalForm[] = [];
  const seenPrincipal = new Set<string>();
  for (const f of usable) {
    const role = roleOf(f.tags, isNoun);
    if (!role) continue;
    const key = `${role}:${f.form}`;
    if (seenPrincipal.has(key)) continue;
    seenPrincipal.add(key);
    principal.push({ form: f.form, tags: uniq(f.tags), role });
  }
  const plurals = uniq(principal.filter((p) => p.role === 'plural').map((p) => p.form));

  const article = isNoun ? genderOf(raw, senses) : null;

  // ---- verb properties, only when the data says so ---------------------------------------------------
  const categories = strings(raw.categories).map((c) => c.toLowerCase());
  const rawTags = strings(raw.raw_tags).map((t) => t.toLowerCase());
  let separable: boolean | null = null;
  let reflexive: boolean | null = null;
  if (pos === 'verb') {
    if (
      rawTags.some((t) => /\buntrennbar\b/.test(t)) ||
      categories.some((c) => /inseparable/.test(c))
    )
      separable = false;
    else if (
      rawTags.some((t) => /\btrennbar\b/.test(t)) ||
      categories.some((c) => /\bseparable verbs\b/.test(c))
    )
      separable = true;
    else {
      const lower = lemma.toLowerCase();
      const split = usable.some((f) => {
        const parts = f.form.split(' ');
        const last = parts[parts.length - 1]!.toLowerCase();
        return (
          parts.length === 2 &&
          !f.tags.includes('participle') &&
          last.length >= 2 &&
          lower.startsWith(last) &&
          lower.length > last.length
        );
      });
      if (split) separable = true;
    }
    if (
      rawTags.some((t) => /reflexiv/.test(t)) ||
      categories.some((c) => /reflexive verbs/.test(c))
    )
      reflexive = true;
  }

  // ---- senses -----------------------------------------------------------------------------------------
  const enTranslations = objects<RawTranslation>(raw.translations).filter(
    (t) => t.lang_code === 'en' && typeof t.word === 'string' && t.word,
  );
  const outSenses: EntrySense[] = senses
    .map((s) => ({
      glosses: strings(s.glosses)
        .map((g) => cleanText(g).slice(0, 300))
        .filter(Boolean),
      tags: uniq(strings(s.tags)),
      index: typeof s.sense_index === 'string' ? s.sense_index.trim() : null,
    }))
    .filter((s) => s.glosses.length > 0)
    .slice(0, MAX_SENSES)
    .map((s) => {
      const out: EntrySense = { glosses: s.glosses, tags: s.tags };
      if (edition === 'de' && s.index) {
        const tr = enTranslations
          .filter(
            (t) => typeof t.sense_index === 'string' && sameSenseIndex(t.sense_index, s.index!),
          )
          .flatMap((t) => cleanTranslation(t.word as string, pos));
        if (tr.length > 0) out.translations = uniq(tr).slice(0, 8);
      }
      return out;
    });
  if (edition === 'de') {
    const linked = new Set(outSenses.flatMap((s) => s.translations ?? []));
    const unlinked = uniq(
      enTranslations
        .filter((t) => typeof t.sense_index !== 'string' || !t.sense_index)
        .flatMap((t) => cleanTranslation(t.word as string, pos)),
    ).filter((w) => !linked.has(w));
    // Translations without a sense index stay unlinked rather than being attached to a guessed sense.
    if (unlinked.length > 0)
      outSenses.push({
        glosses: [],
        tags: ['unlinked-translations'],
        translations: unlinked.slice(0, 8),
      });
  }

  // ---- sounds -----------------------------------------------------------------------------------------
  const sounds = objects<RawSound>(raw.sounds);
  const ipa = uniq(
    sounds.map((s) => (typeof s.ipa === 'string' ? s.ipa.trim() : '')).filter(Boolean),
  ).slice(0, 4);
  const audioFiles = sounds
    .filter((s) => typeof s.audio === 'string' && s.audio)
    .map((s) => ({
      file: s.audio as string,
      ogg: typeof s.ogg_url === 'string' ? s.ogg_url : null,
      mp3: typeof s.mp3_url === 'string' ? s.mp3_url : null,
      tags: strings(s.tags),
    }))
    .filter((a, i, all) => all.findIndex((b) => b.file === a.file) === i)
    .slice(0, 3);

  const etymology = typeof raw.etymology_number === 'number' ? raw.etymology_number : 0;
  const id = entryId([source, lemma, pos, etymology, article, outSenses[0]?.glosses[0] ?? '']);

  return {
    kind: 'entry',
    entry: {
      id,
      lemma,
      lemmaNormalised: normalizeLemma(lemma),
      pos,
      article,
      plurals,
      forms: principal,
      ipa,
      audioFiles,
      senses: outSenses,
      separable,
      reflexive,
      auxiliary: auxiliaries.length > 0 ? [...auxiliaries].sort().join(',') : null,
      source,
    },
    forms: [...formMap.values()],
  };
}

/** "AM" stands for "Allgemeinmedizin", but it is not a form of it. */
const altOf = (s: RawSense) =>
  strings(s.tags).includes('abbreviation') ? [] : objects<{ word?: unknown }>(s.alt_of);

function sameSenseIndex(a: string, b: string): boolean {
  const parts = (s: string) => s.split(/[,\s]+/).filter(Boolean);
  const pb = parts(b);
  return parts(a).some((x) => pb.includes(x));
}

// ---- importer -------------------------------------------------------------------------------------------

export interface KaikkiImportOptions extends ImportOptions {
  edition: KaikkiEdition;
  source: LineSource;
  /** Dump identifier, e.g. "enwiktionary 2026-10-01". Stored in source_revision. */
  revision?: string | null;
  /** Skip this many input lines (manual resume after an interruption; a re-run without it is also safe). */
  skipLines?: number;
}

export interface KaikkiImportStats {
  lines: number;
  entries: number;
  forms: number;
  formOfLinks: number;
  formOfLinked: number;
  otherLanguage: number;
  malformed: number;
  [k: string]: number;
}

const dedupeById = <T extends { id: string }>(rows: T[]) => [
  ...new Map(rows.map((r) => [r.id, r])).values(),
];

const textArray = (values: string[]) => pgArray(values, 'text');

export async function importKaikki(db: Db, opts: KaikkiImportOptions): Promise<KaikkiImportStats> {
  const batchSize = opts.batchSize ?? 500;
  const revision = opts.revision ?? null;
  const stats: KaikkiImportStats = {
    lines: 0,
    entries: 0,
    forms: 0,
    formOfLinks: 0,
    formOfLinked: 0,
    otherLanguage: 0,
    malformed: 0,
  };
  const source = editionSource(opts.edition);
  const spoolDir = await mkdtemp(join(tmpdir(), 'gvs-kaikki-'));
  const spoolPath = join(spoolDir, 'form-of.jsonl');
  const spool = createWriteStream(spoolPath, { encoding: 'utf8' });

  let entries: ParsedEntry[] = [];
  let forms: Map<string, ParsedForm[]> = new Map();

  const flush = async () => {
    if (entries.length === 0) return;
    const rows = dedupeById(entries);
    const batchForms = forms;
    entries = [];
    forms = new Map();
    await db.transaction(async (tx) => {
      await tx
        .insert(dictionaryEntry)
        .values(
          rows.map((e) => ({
            id: e.id,
            lemma: e.lemma,
            lemmaNormalised: e.lemmaNormalised,
            pos: e.pos,
            article: e.article,
            plurals: e.plurals,
            forms: e.forms,
            ipa: e.ipa,
            audioFiles: e.audioFiles,
            senses: e.senses,
            separable: e.separable,
            reflexive: e.reflexive,
            auxiliary: e.auxiliary,
            source: e.source,
            sourceRevision: revision,
          })),
        )
        .onConflictDoUpdate({
          target: dictionaryEntry.id,
          set: {
            lemma: sql.raw('excluded.lemma'),
            lemmaNormalised: sql.raw('excluded.lemma_normalised'),
            pos: sql.raw('excluded.pos'),
            article: sql.raw('excluded.article'),
            plurals: sql.raw('excluded.plurals'),
            forms: sql.raw('excluded.forms'),
            ipa: sql.raw('excluded.ipa'),
            audioFiles: sql.raw('excluded.audio_files'),
            senses: sql.raw('excluded.senses'),
            separable: sql.raw('excluded.separable'),
            reflexive: sql.raw('excluded.reflexive'),
            auxiliary: sql.raw('excluded.auxiliary'),
            source: sql.raw('excluded.source'),
            sourceRevision: sql.raw('excluded.source_revision'),
            importedAt: sql`now()`,
          },
        });
      const ids = rows.map((r) => r.id);
      await tx.delete(dictionaryForm).where(inArray(dictionaryForm.entryId, ids));
      const formRows = rows.flatMap((e) =>
        (batchForms.get(e.id) ?? []).map((f) => ({
          entryId: e.id,
          form: f.form,
          formNormalised: f.formNormalised,
          tags: f.tags,
        })),
      );
      for (let i = 0; i < formRows.length; i += 4000) {
        await tx.insert(dictionaryForm).values(formRows.slice(i, i + 4000));
      }
      stats.forms += formRows.length;
    });
    stats.entries += rows.length;
    opts.onProgress?.({ phase: `kaikki-${opts.edition}`, lines: stats.lines, stats: { ...stats } });
  };

  try {
    const skip = opts.skipLines ?? 0;
    for await (const line of toLines(opts.source)) {
      if (opts.signal?.aborted) throw new Error('Import aborted');
      stats.lines += 1;
      if (stats.lines <= skip) continue;
      const parsed = parseKaikkiLine(line, opts.edition);
      switch (parsed.kind) {
        case 'malformed':
          stats.malformed += 1;
          break;
        case 'skip':
          if (parsed.reason === 'other_language') stats.otherLanguage += 1;
          break;
        case 'form_of':
          for (const link of parsed.links) {
            stats.formOfLinks += 1;
            if (!spool.write(JSON.stringify(link) + '\n')) await once(spool, 'drain');
          }
          break;
        case 'entry':
          entries.push(parsed.entry);
          forms.set(parsed.entry.id, parsed.forms);
          if (entries.length >= batchSize) await flush();
          break;
      }
    }
    await flush();
    spool.end();
    await once(spool, 'finish');

    // Phase 2: link inflected-form entries to their lemma entries (which may appear later in the file).
    if (existsSync(spoolPath)) {
      const rl = createInterface({
        input: createReadStream(spoolPath, 'utf8'),
        crlfDelay: Infinity,
      });
      let batch: FormOfLink[] = [];
      const linkBatch = async () => {
        if (batch.length === 0) return;
        const current = batch;
        batch = [];
        const res = await db.execute(sql`
          insert into dictionary_form (entry_id, form, form_normalised, tags)
          select distinct on (e.id, v.fn) e.id, v.form, v.fn, string_to_array(v.tags, ',')
          from unnest(
            ${textArray(current.map((l) => l.form))},
            ${textArray(current.map((l) => normalizeLemma(l.form)))},
            ${textArray(current.map((l) => normalizeLemma(l.target)))},
            ${textArray(current.map((l) => l.pos))},
            ${textArray(current.map((l) => l.tags.join(',')))}
          ) as v(form, fn, target, pos, tags)
          join dictionary_entry e
            on e.lemma_normalised = v.target and e.pos = v.pos and e.source = ${source}
          where v.fn <> e.lemma_normalised
            and not exists (
              -- Also when it is in the table of a homonym: "Bände" belongs to "der Band", not to "die Band".
              select 1 from dictionary_form f join dictionary_entry h on h.id = f.entry_id
              where f.form_normalised = v.fn and h.lemma_normalised = e.lemma_normalised
                and h.pos = e.pos and h.source = e.source)
        `);
        stats.formOfLinked += res.rowCount ?? 0;
      };
      for await (const l of rl) {
        batch.push(JSON.parse(l) as FormOfLink);
        if (batch.length >= 1000) await linkBatch();
      }
      await linkBatch();
    }
  } finally {
    spool.destroy();
    await rm(spoolDir, { recursive: true, force: true });
  }
  // Without fresh statistics the first lookups after a bulk load get slow query plans.
  await db.execute(sql`analyze dictionary_entry, dictionary_form`);
  return stats;
}
