/**
 * Word families and compound nouns. Candidates are built from the word (prefixes, suffixes, linking letters) and
 * looked up by key, so the dictionary is never scanned. Only words the dictionary has are returned, each with the
 * article of its own entry. That two words look alike does not prove that they are related: only what the
 * dictionary itself says counts as evidence.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { isKnownAs, knownWordOf } from '@gvs/shared';
import type { Article, CompoundPart, FamilyWord, WordFamily, WordType } from '@gvs/shared';
import type { Db } from '../../../db/client.js';
import { dictionaryEntry, note } from '../../../db/schema.js';
import { notFound } from '../../../lib/errors.js';
import { wordTypeFromPos } from '../../generation/service.js';
import type { EntrySense, PrincipalForm } from '../../lexicon/kaikki.js';
import { groupEntries } from './analyse.js';
import {
  byLemma,
  entriesByForm,
  entriesByLemma,
  hasDictionary,
  lemmaKey,
  ownWords,
} from './lookup.js';
import type { EntryFacts } from './lookup.js';
import { SEPARABLE_PREFIXES } from './text.js';

const MAX_RELATED = 40;
const MAX_SPLITS = 3;
const MAX_COMPOUND_LENGTH = 45;

const INSEPARABLE = [
  'be',
  'emp',
  'ent',
  'er',
  'ge',
  'hinter',
  'miss',
  'über',
  'um',
  'unter',
  'ver',
  'wider',
  'zer',
];
const VERB_PREFIXES = [...new Set([...SEPARABLE_PREFIXES, ...INSEPARABLE])];

/* ------------------------------------------------------------------------------- candidates --------------- */

export interface Candidate {
  lemma: string;
  wordType: WordType;
  reason: string;
}

/** The last stem vowel with its umlaut: fahr → fähr, haus → häus. Null when there is none. */
export function umlaut(stem: string): string | null {
  const m = /^(.*?)(au|a|o|u)([^aeiouäöü]*)$/u.exec(stem);
  if (!m) return null;
  const to: Record<string, string> = { au: 'äu', a: 'ä', o: 'ö', u: 'ü' };
  return m[1]! + to[m[2]!]! + m[3]!;
}
const withUmlaut = (stem: string) => [stem, umlaut(stem)].filter((s): s is string => s !== null);

/** The other way round: häus → haus, jäg → jag. */
const withoutUmlaut = (stem: string) =>
  stem.replace(
    /(äu|ä|ö|ü)(?=[^aeiouäöü]*$)/u,
    (v) => ({ äu: 'au', ä: 'a', ö: 'o', ü: 'u' })[v] ?? v,
  );

/** fahren → fahr, wandern → wander, tun → tu. */
export function verbStem(infinitive: string): string | null {
  if (/e[lr]n$/.test(infinitive)) return infinitive.slice(0, -1);
  if (infinitive.endsWith('en')) return infinitive.slice(0, -2);
  if (infinitive.endsWith('n')) return infinitive.slice(0, -1);
  return null;
}
const infinitives = (stem: string) =>
  /e[lr]$/.test(stem) ? [`${stem}n`] : [`${stem}en`, `${stem}n`];

const NOUN_FROM_VERB = ['ung', 'er', 'erin', 'e', '', 't', 'erei', 'nis', 'ling'];
const ADJECTIVE_ENDINGS = ['lich', 'ig', 'isch', 'bar', 'sam', 'haft', 'los', 'voll'];
const NOUN_FROM_ADJECTIVE = ['heit', 'keit', 'igkeit', 'e', 'nis', 'schaft', 'tum'];
const NOUN_FROM_NOUN = ['chen', 'lein', 'in', 'schaft', 'er', 'heit', 'ler', 'tum'];

function familyOfVerb(verb: string, principal: PrincipalForm[]): Candidate[] {
  const out: Candidate[] = [];
  const add = (lemma: string, wordType: WordType, reason: string) =>
    out.push({ lemma, wordType, reason });

  const bases = [verb];
  for (const p of VERB_PREFIXES) {
    add(p + verb, 'verb', `${p}- + ${verb}`);
    if (verb.startsWith(p) && verb.length - p.length >= 4) {
      const base = verb.slice(p.length);
      bases.push(base);
      add(base, 'verb', `${verb} = ${p}- + ${base}`);
      for (const q of VERB_PREFIXES) add(q + base, 'verb', `${q}- + ${base}`);
    }
  }
  for (const base of bases) {
    const stem = verbStem(base);
    if (!stem || stem.length < 2) continue;
    add(base, 'noun', `${base} used as a noun`);
    for (const s of withUmlaut(stem)) {
      for (const e of NOUN_FROM_VERB) add(s + e, 'noun', e ? `${s}- + -${e}` : `stem ${s}-`);
      add(`ge${s}`, 'noun', `ge- + ${s}`);
      add(`ge${s}e`, 'noun', `ge- + ${s} + -e`);
      for (const e of ['bar', 'lich', 'ig', 'sam', 'haft'])
        add(s + e, 'adjective', `${s}- + -${e}`);
      if (base === verb)
        for (const p of VERB_PREFIXES)
          for (const e of ['ung', 't', 'er', 'e', ''])
            add(p + s + e, 'noun', `${p}- + ${s}-${e ? ` + -${e}` : ''}`);
    }
  }
  // Strong verbs change their vowel. The changed stem is taken from the forms in the dictionary: sprach → Sprache.
  for (const f of principal) {
    const form = f.form.toLocaleLowerCase('de');
    if (!/^\p{L}+$/u.test(form)) continue;
    const stem =
      f.role === 'preterite'
        ? form.replace(/te$/, '')
        : f.role === 'participle2'
          ? (/ge(\p{L}{2,})en$/u.exec(form)?.[1] ?? '')
          : '';
    if (stem.length < 3 || stem === verbStem(verb)) continue;
    for (const s of withUmlaut(stem))
      for (const e of ['', 'e', 't', 'er'])
        add(s + e, 'noun', `from the form ${f.form}${e ? ` + -${e}` : ''}`);
  }
  return out;
}

function familyOfNoun(noun: string): Candidate[] {
  const out: Candidate[] = [];
  const add = (lemma: string, wordType: WordType, reason: string) =>
    out.push({ lemma, wordType, reason });
  add(noun, 'verb', `${noun} as a verb`);
  const stems = noun.endsWith('e') && noun.length > 3 ? [noun, noun.slice(0, -1)] : [noun];
  for (const stem of stems) {
    for (const s of withUmlaut(stem)) {
      for (const e of ADJECTIVE_ENDINGS) {
        add(s + e, 'adjective', `${s} + -${e}`);
        if (e === 'los' || e === 'voll') add(`${s}s${e}`, 'adjective', `${s} + -s- + -${e}`);
      }
      for (const e of NOUN_FROM_NOUN) add(s + e, 'noun', `${s} + -${e}`);
      for (const v of infinitives(s)) {
        add(v, 'verb', `verb with the stem ${s}-`);
        for (const p of ['be', 'ver', 'ent', 'er', 'an', 'auf', 'aus', 'ein'])
          add(p + v, 'verb', `${p}- + ${s} + -en`);
      }
    }
  }
  for (const e of ['erin', 'ung', 'erei', 'er', 'in', 'nis', 'schaft', 'chen', 'lein', 'e', 't']) {
    if (!noun.endsWith(e) || noun.length - e.length < 3) continue;
    const base = noun.slice(0, -e.length);
    const reason = `${noun} ends in -${e}`;
    const plain = withoutUmlaut(base);
    for (const b of new Set([base, plain])) {
      for (const v of infinitives(b)) {
        add(v, 'verb', reason);
        for (const p of VERB_PREFIXES) if (v.startsWith(p)) add(v.slice(p.length), 'verb', reason);
      }
      if (['in', 'schaft', 'chen', 'lein', 'er'].includes(e)) {
        add(b, 'noun', reason);
        add(`${b}e`, 'noun', reason);
      }
      if (e === 'e' || e === 'nis' || e === 'schaft') add(b, 'adjective', reason);
      if (e === 'er') add(`${b}erin`, 'noun', `${noun} + -in`);
    }
  }
  for (const e of ['igkeit', 'keit', 'heit'])
    if (noun.endsWith(e)) {
      add(noun.slice(0, -e.length), 'adjective', `${noun} ends in -${e}`);
      add(noun.slice(0, -e.length), 'noun', `${noun} ends in -${e}`);
    }
  return out;
}

function familyOfAdjective(adjective: string): Candidate[] {
  const out: Candidate[] = [];
  const add = (lemma: string, wordType: WordType, reason: string) =>
    out.push({ lemma, wordType, reason });
  add(`un${adjective}`, 'adjective', `un- + ${adjective}`);
  if (adjective.startsWith('un') && adjective.length > 4)
    add(adjective.slice(2), 'adjective', `${adjective} = un- + ${adjective.slice(2)}`);
  for (const e of NOUN_FROM_ADJECTIVE) add(adjective + e, 'noun', `${adjective} + -${e}`);
  for (const s of withUmlaut(adjective)) {
    add(`${s}e`, 'noun', `${s} + -e`);
    for (const e of ['lich', 'sam', 'haft']) add(s + e, 'adjective', `${s} + -${e}`);
    for (const v of [`${s}en`, `${s}ern`])
      for (const p of ['', 'be', 'er', 'ver'])
        add(p + v, 'verb', `${p ? `${p}- + ` : ''}${s} + -${v.slice(s.length)}`);
  }
  for (const e of ADJECTIVE_ENDINGS) {
    if (!adjective.endsWith(e) || adjective.length - e.length < 3) continue;
    const base = adjective.slice(0, -e.length);
    const reason = `${adjective} ends in -${e}`;
    const plain = withoutUmlaut(base);
    for (const b of new Set([base, plain, base.replace(/s$/, '')])) {
      for (const n of [b, `${b}e`]) add(n, 'noun', reason);
      for (const v of infinitives(b)) add(v, 'verb', reason);
      add(b, 'adjective', reason);
    }
  }
  return out;
}

export function familyCandidates(
  lemma: string,
  wordType: WordType,
  principal: PrincipalForm[] = [],
): Candidate[] {
  if (!/^\p{L}{2,}$/u.test(lemma)) return [];
  const list =
    wordType === 'verb'
      ? familyOfVerb(lemma, principal)
      : wordType === 'noun'
        ? familyOfNoun(lemma)
        : wordType === 'adjective'
          ? familyOfAdjective(lemma)
          : [];
  const seen = new Set<string>([`${lemma}|${wordType}`]);
  return list.filter((c) => {
    const key = `${c.lemma}|${c.wordType}`;
    if (c.lemma.length < 3 || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/* -------------------------------------------------------------------------------- compounds --------------- */

const LINKING = ['', 's', 'es', 'n', 'en', 'er', 'e', 'ens', '-'];
/** They exist as nouns of their own, but at the end of a word they are nearly always endings. */
const ENDINGS = new Set(
  'chen ei er erin heit in keit lein ling nis schaft tum ung igkeit rich ion ist tion'.split(' '),
);

interface Part {
  entry: EntryFacts;
  written: string;
  linking: string;
  cost: number;
}
export interface SplitSource {
  lemmas: Map<string, EntryFacts[]>;
  /** Plural forms of nouns: "häuser" → Haus. */
  plurals: Map<string, EntryFacts[]>;
}

/** Everything that has to be looked up to split this word. */
export function compoundKeys(word: string): { lemmas: string[]; plurals: string[] } {
  const w = word.toLocaleLowerCase('de');
  const lemmas = new Set<string>();
  const plurals = new Set<string>();
  if (w.length > MAX_COMPOUND_LENGTH) return { lemmas: [], plurals: [] };
  for (let i = 0; i < w.length; i++)
    for (let j = i + 2; j <= w.length; j++) {
      if (i === 0 && j === w.length) continue;
      const piece = w.slice(i, j);
      if (!/^\p{L}/u.test(piece) || !/\p{L}$/u.test(piece)) continue;
      lemmas.add(piece);
      if (j < w.length) {
        // Schul(e)-, Wohn(en)-, Wander(n)-
        for (const e of ['e', 'en', 'n']) lemmas.add(piece + e);
        plurals.add(piece);
      }
    }
  return { lemmas: [...lemmas], plurals: [...plurals] };
}

/** The dictionary words a piece in front of another part can stand for, with how unusual that would be. */
function heads(piece: string, src: SplitSource): Part[] {
  const out: Part[] = [];
  for (const linking of LINKING) {
    if (linking && !piece.endsWith(linking)) continue;
    const written = linking ? piece.slice(0, -linking.length) : piece;
    if (written.length < 2 || written.endsWith('-')) continue;
    for (const entry of src.lemmas.get(written) ?? []) {
      if (written.length === 2 && entry.wordType !== 'noun') continue;
      if (entry.wordType === 'noun') {
        const plain = linking === '' || linking === '-';
        const cost = plain ? 0 : linking === 's' ? 0.5 : linking === 'n' ? 0.5 : 1;
        out.push({ entry, written, linking, cost: cost + (written.length === 2 ? 2 : 0) });
      } else if (entry.wordType === 'adjective') {
        if (linking === '' || linking === '-') out.push({ entry, written, linking, cost: 0.5 });
        else if (linking === 'en') out.push({ entry, written, linking, cost: 1 });
      } else if (entry.wordType !== 'verb' && (linking === '' || linking === '-')) {
        out.push({ entry, written, linking, cost: 1 });
      }
    }
  }
  // Schulhaus: Schule without its -e. Wohnzimmer, Lesebuch: the stem of a verb, sometimes with an -e-.
  for (const entry of src.lemmas.get(`${piece}e`) ?? [])
    if (entry.wordType === 'noun') out.push({ entry, written: piece, linking: '', cost: 1 });
  for (const linking of ['', 'e']) {
    if (linking && !piece.endsWith('e')) continue;
    const written = linking ? piece.slice(0, -1) : piece;
    if (written.length < 2) continue;
    for (const infinitive of [`${written}en`, `${written}n`])
      for (const entry of src.lemmas.get(infinitive) ?? [])
        if (entry.wordType === 'verb' && verbStem(infinitive) === written)
          out.push({ entry, written, linking, cost: linking ? 1.5 : 1 });
  }
  for (const entry of src.plurals.get(piece) ?? [])
    if (entry.wordType === 'noun') out.push({ entry, written: piece, linking: '', cost: 0.5 });

  // The same dictionary word only once per piece, in its simplest reading.
  const best = new Map<string, Part>();
  for (const p of out.sort((a, b) => a.cost - b.cost))
    if (!best.has(p.entry.entryId)) best.set(p.entry.entryId, p);
  const nouns = new Set([...best.values()].map((p) => `${p.entry.normalised}|${p.entry.wordType}`));
  return [...best.values()].filter(
    // "der Kranke" is the adjective "krank" used as a noun: krank(en) + Haus says the same.
    (p) =>
      !(
        p.entry.wordType === 'noun' &&
        p.entry.normalised.endsWith('e') &&
        nouns.has(`${p.entry.normalised.slice(0, -1)}|adjective`)
      ),
  );
}

export interface Split {
  parts: Part[];
  cost: number;
}

/**
 * All ways to read a noun as a compound, most plausible first. Every part is a dictionary word, the last one is a
 * noun, and its article is the article the dictionary gives for the compound itself.
 */
export function splitCompound(word: string, article: Article | null, src: SplitSource): Split[] {
  if (!article || word.length > MAX_COMPOUND_LENGTH) return [];
  const w = word.toLocaleLowerCase('de');
  const memo = new Map<number, Split[]>();

  /** Ways to read w[0, end) as one or more parts in front of another part. */
  function front(end: number, depth: number): Split[] {
    const cached = memo.get(end * 8 + depth);
    if (cached) return cached;
    const whole = heads(w.slice(0, end), src).map((p) => ({ parts: [p], cost: p.cost }));
    let result = whole;
    if (whole.length === 0 && depth < 3) {
      result = [];
      for (let i = 2; i <= end - 2; i++) {
        const rest = heads(w.slice(i, end), src);
        if (rest.length === 0) continue;
        for (const left of front(i, depth + 1))
          for (const p of rest)
            result.push({ parts: [...left.parts, p], cost: left.cost + p.cost + 3 });
      }
      result.sort((a, b) => a.cost - b.cost);
      result = result.slice(0, 5);
    }
    memo.set(end * 8 + depth, result);
    return result;
  }

  const splits: Split[] = [];
  for (let i = 2; i <= w.length - 3; i++) {
    const tail = w.slice(i);
    if (!/^\p{L}/u.test(tail) || ENDINGS.has(tail)) continue;
    const last = (src.lemmas.get(tail) ?? []).filter(
      (e) => e.wordType === 'noun' && e.article === article,
    );
    if (last.length === 0) continue;
    for (const left of front(i, 0)) {
      const shortest = Math.min(tail.length, ...left.parts.map((p) => p.written.length));
      splits.push({
        parts: [...left.parts, { entry: last[0]!, written: tail, linking: '', cost: 0 }],
        cost: left.cost + left.parts.length * 2 + (shortest <= 3 ? 4 - shortest : 0),
      });
    }
  }
  splits.sort((a, b) => a.cost - b.cost || a.parts[0]!.written.length - b.parts[0]!.written.length);
  // Homographs make the same split twice (die Bank, die Bank).
  const seen = new Set<string>();
  return splits.filter((s) => {
    const key = s.parts.map((p) => `${p.entry.lemma}|${p.entry.wordType}|${p.linking}`).join('+');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/* ---------------------------------------------------------------------------------- service --------------- */

type EntryRow = typeof dictionaryEntry.$inferSelect;
type Target = { noteId?: string; lemma?: string; entryId?: string };

const englishGloss = (row: Pick<EntryRow, 'senses' | 'source'> | undefined): string | null => {
  const senses = (row?.senses ?? []) as EntrySense[];
  const all =
    row?.source === 'de-wiktionary'
      ? senses.flatMap((s) => s.translations ?? [])
      : senses.map((s) => s.glosses[0] ?? '');
  return all.find(Boolean) ?? null;
};
const mentions = (row: EntryRow | undefined, word: string): boolean => {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `(?<!\\p{L})(?:of|from|von|zu) (?:der |die |das )?[“"„']?${escaped}(?!\\p{L})`,
    'u',
  );
  return ((row?.senses ?? []) as EntrySense[]).some((s) => s.glosses.some((g) => re.test(g)));
};

export async function wordFamily(db: Db, userId: string, target: Target): Promise<WordFamily> {
  let lemma = target.lemma ?? '';
  let wanted: { wordType: WordType; article: Article | null } | null = null;
  if (target.noteId) {
    const [row] = await db
      .select()
      .from(note)
      .where(and(eq(note.id, target.noteId), eq(note.ownerId, userId), isNull(note.deletedAt)));
    if (!row) throw notFound('Note');
    const known = knownWordOf(row);
    if (!known)
      return {
        lemma: row.german,
        wordType: row.wordType,
        article: null,
        dictionaryAvailable: await hasDictionary(db),
        inDictionary: false,
        splits: [],
        related: [],
      };
    lemma = known.lemma;
    wanted = known;
  } else if (target.entryId) {
    const [row] = await db
      .select({ lemma: dictionaryEntry.lemma })
      .from(dictionaryEntry)
      .where(eq(dictionaryEntry.id, target.entryId));
    if (!row) throw notFound('Dictionary entry');
    lemma = row.lemma;
  }

  const key = lemmaKey(lemma);
  let base = groupEntries(await entriesByLemma(db, [key]));
  if (target.entryId) base = base.filter((e) => e.entryIds.includes(target.entryId!));
  if (wanted) base = base.filter((e) => isKnownAs(e, { ...wanted, lemma: key, forms: [] }));
  if (base.length === 0) {
    return {
      lemma,
      wordType: wanted?.wordType ?? null,
      article: null,
      dictionaryAvailable: await hasDictionary(db),
      inDictionary: false,
      splits: [],
      related: [],
    };
  }

  const baseRows = await db
    .select()
    .from(dictionaryEntry)
    .where(
      inArray(
        dictionaryEntry.id,
        base.flatMap((b) => b.entryIds),
      ),
    );
  const candidates = new Map<string, Candidate>();
  for (const row of baseRows)
    for (const c of familyCandidates(
      row.lemmaNormalised,
      wordTypeFromPos(row.pos),
      row.forms as PrincipalForm[],
    ))
      if (!candidates.has(`${c.lemma}|${c.wordType}`))
        candidates.set(`${c.lemma}|${c.wordType}`, c);

  const nouns = base.filter((b) => b.wordType === 'noun' && b.article);
  const compound = nouns.length > 0 ? compoundKeys(key) : { lemmas: [], plurals: [] };
  const [hits, pluralHits, own] = await Promise.all([
    entriesByLemma(db, [...[...candidates.values()].map((c) => c.lemma), ...compound.lemmas]),
    compound.plurals.length > 0 ? entriesByForm(db, compound.plurals) : Promise.resolve([]),
    ownWords(db, userId),
  ]);

  const src: SplitSource = { lemmas: new Map(), plurals: new Map() };
  const add = (map: Map<string, EntryFacts[]>, k: string, e: EntryFacts) => {
    const list = map.get(k);
    if (list) list.push(e);
    else map.set(k, [e]);
  };
  const grouped = groupEntries(hits);
  for (const e of grouped) add(src.lemmas, e.normalised, e);
  for (const f of pluralHits)
    if (f.wordType === 'noun' && f.tags.includes('plural')) add(src.plurals, f.form, f);
  const splits = nouns.flatMap((n) => splitCompound(key, n.article, src)).slice(0, MAX_SPLITS);

  const baseKeys = new Set(base.map((b) => `${b.normalised}|${b.wordType}`));
  const found = grouped.filter(
    (e) =>
      candidates.has(`${e.normalised}|${e.wordType}`) &&
      !baseKeys.has(`${e.normalised}|${e.wordType}`),
  );

  const wantedRows = new Set([
    ...found.map((e) => e.entryId),
    ...splits.flatMap((s) => s.parts.map((p) => p.entry.entryId)),
  ]);
  const rows = new Map(
    wantedRows.size === 0
      ? []
      : (
          await db
            .select()
            .from(dictionaryEntry)
            .where(inArray(dictionaryEntry.id, [...wantedRows]))
        ).map((r) => [r.id, r]),
  );
  const mine = byLemma(own);
  const toWord = (e: EntryFacts): FamilyWord => ({
    entryId: e.entryId,
    lemma: e.lemma,
    wordType: e.wordType,
    article: e.article,
    gloss: englishGloss(rows.get(e.entryId)),
    noteId: (mine.get(lemmaKey(e.lemma)) ?? []).find((k) => isKnownAs(e, k))?.noteId ?? null,
  });

  const related = found.map((e) => {
    const c = candidates.get(`${e.normalised}|${e.wordType}`)!;
    // The entry of one of the two words names the other one ("agent noun of fahren"), or the dictionary marks the
    // prefix as separable, which means that the rest is a verb of its own.
    const named =
      base.some((b) => mentions(rows.get(e.entryId), b.lemma)) ||
      baseRows.some((b) => mentions(b, e.lemma));
    const separable =
      e.wordType === 'verb' &&
      base.some(
        (b) =>
          b.wordType === 'verb' &&
          ((e.separable === true &&
            SEPARABLE_PREFIXES.some((p) => p + b.normalised === e.normalised)) ||
            (b.separable === true &&
              SEPARABLE_PREFIXES.some((p) => p + e.normalised === b.normalised))),
      );
    return {
      ...toWord(e),
      reason: c.reason,
      evidence: named || separable ? ('dictionary' as const) : ('pattern' as const),
    };
  });
  related.sort(
    (a, b) =>
      Number(b.evidence === 'dictionary') - Number(a.evidence === 'dictionary') ||
      a.lemma.length - b.lemma.length ||
      a.lemma.localeCompare(b.lemma, 'de'),
  );

  return {
    lemma: base[0]!.lemma,
    wordType: base[0]!.wordType,
    article: base.length === 1 ? base[0]!.article : null,
    dictionaryAvailable: true,
    inDictionary: true,
    splits: splits.map((s) =>
      s.parts.map((p): CompoundPart => ({
        ...toWord(p.entry),
        written: p.written,
        linking: p.linking,
      })),
    ),
    related: related.slice(0, MAX_RELATED),
  };
}
