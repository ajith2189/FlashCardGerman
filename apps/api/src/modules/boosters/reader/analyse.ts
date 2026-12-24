import { isKnownAs, surfaceKey } from '@gvs/shared';
import type { ReaderAnalysis, ReaderCandidate, ReaderWord } from '@gvs/shared';
import type { Db } from '../../../db/client.js';
import {
  byLemma,
  entriesByForm,
  entriesByLemma,
  hasDictionary,
  lemmaKey,
  ownWords,
  ranksOf,
} from './lookup.js';
import type { EntryFacts, OwnWord } from './lookup.js';
import { segmentText, separatedPairs } from './text.js';
import type { TextWord } from './text.js';

const MAX_CANDIDATES = 8;

/** Written variants of one word: "geht's" is "geht", "usw." may be listed without the full stop. */
function variants(key: string): string[] {
  const out = [key];
  if (key.endsWith("'s")) out.push(key.slice(0, -2));
  if (key.endsWith('.')) out.push(key.slice(0, -1));
  if (/\.\S/.test(key)) out.push(key.replace(/\.(?=\S)/g, '. '));
  if (/\. /.test(key)) out.push(key.replace(/\. /g, '.'));
  return out;
}

const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

/** Entries with the same facts are one choice for the reader: senses of one word, and both Wiktionary editions. */
export function groupEntries(entries: EntryFacts[]): (EntryFacts & { entryIds: string[] })[] {
  const groups = new Map<string, EntryFacts[]>();
  for (const e of entries) push(groups, `${e.lemma}|${e.wordType}|${e.article ?? ''}`, e);
  for (const [key, list] of groups) {
    const { lemma, wordType, article } = list[0]!;
    if (wordType !== 'noun' || article) continue;
    // One edition knows the gender, the other does not say: the same word, unless there are several genders.
    const withArticle = [...groups].filter(([k]) => k !== key && k.startsWith(`${lemma}|noun|`));
    const otherEdition = withArticle[0]?.[1].every((o) => list.every((e) => e.source !== o.source));
    if (withArticle.length === 1 && otherEdition) {
      groups.delete(key);
    }
  }
  return [...groups.values()].map((list) => {
    // English glosses come from the English edition; the German one fills in when it is the only source.
    const english = list.filter((e) => e.source === 'en-wiktionary');
    const use = english.length > 0 ? english : list;
    return { ...use[0]!, entryIds: [...new Set(use.map((e) => e.entryId))].slice(0, 6) };
  });
}

/** In German the capital decides between "essen" and "das Essen", unless every word would have one here. */
function fitsCase(word: TextWord, lemma: string): boolean {
  if (word.caseless) return true;
  const upper = (s: string) => /^\P{L}*\p{Lu}/u.test(s);
  return upper(word.surface) === upper(lemma);
}

const isFiniteForm = (tags: string[]) =>
  !tags.some((t) => t === 'participle' || t === 'participle-2' || t === 'infinitive-zu');

export async function analyseText(db: Db, userId: string, text: string): Promise<ReaderAnalysis> {
  const sentences = segmentText(text);
  const keys = new Set<string>();
  for (const s of sentences) for (const w of s.words) keys.add(surfaceKey(w.surface));
  const lookupKeys = new Set([...keys].flatMap(variants));

  const [dictionaryAvailable, lemmaHits, formHits, own] = await Promise.all([
    hasDictionary(db),
    entriesByLemma(db, lookupKeys),
    entriesByForm(db, lookupKeys),
    ownWords(db, userId),
  ]);
  const lemmaIndex = new Map<string, EntryFacts[]>();
  for (const e of lemmaHits) push(lemmaIndex, e.normalised, e);
  const formIndex = new Map<string, EntryFacts[]>();
  /** Written form → infinitives it can be a finite form of. */
  const finite = new Map<string, Set<string>>();
  const addFinite = (form: string, infinitive: string) =>
    finite.set(form, (finite.get(form) ?? new Set()).add(infinitive));
  for (const f of formHits) {
    push(formIndex, f.form, f);
    if (f.wordType === 'verb' && isFiniteForm(f.tags)) addFinite(f.form, f.normalised);
  }
  for (const e of lemmaHits) if (e.wordType === 'verb') addFinite(e.normalised, e.normalised);

  // Separated verbs: "rufe … an" is a suggestion when the dictionary has the verb "anrufen" or the form "rufe an".
  const pairs = sentences.map((s) => separatedPairs(text, s));
  const wantedLemmas = new Set<string>();
  const wantedForms = new Set<string>();
  sentences.forEach((s, si) => {
    for (const pair of pairs[si]!) {
      const prefix = s.words[pair.prefix]!.surface;
      for (const v of pair.verbs) {
        const key = surfaceKey(s.words[v]!.surface);
        wantedForms.add(`${key} ${prefix}`);
        for (const infinitive of finite.get(key) ?? []) wantedLemmas.add(prefix + infinitive);
      }
    }
  });
  const separableByLemma = new Map<string, EntryFacts[]>();
  const separableByForm = new Map<string, EntryFacts[]>();
  if (wantedForms.size > 0) {
    const [lemmas, forms] = await Promise.all([
      entriesByLemma(db, wantedLemmas),
      entriesByForm(db, wantedForms),
    ]);
    for (const e of lemmas)
      if (e.wordType === 'verb' && e.separable !== false) push(separableByLemma, e.normalised, e);
    for (const f of forms) if (f.wordType === 'verb') push(separableByForm, f.form, f);
  }

  const allEntries = [
    ...lemmaHits,
    ...formHits,
    ...[...separableByLemma.values()].flat(),
    ...[...separableByForm.values()].flat(),
  ];
  const ranks = await ranksOf(db, [...lookupKeys, ...allEntries.map((e) => e.normalised)]);
  const mine = byLemma(own);
  const ownForms = new Set(own.flatMap((w) => w.forms));

  const candidate = (
    g: EntryFacts & { entryIds: string[] },
    likely: boolean,
    separated: boolean,
  ): ReaderCandidate => ({
    entryIds: g.entryIds,
    lemma: g.lemma,
    wordType: g.wordType,
    article: g.article,
    likely,
    separated,
    rank: ranks.get(g.normalised) ?? null,
    known: (mine.get(lemmaKey(g.lemma)) ?? []).some((k: OwnWord) => isKnownAs(g, k)),
  });

  const words: ReaderWord[] = [];
  const wordIndex = new Map<string, number>();
  function indexOf(w: TextWord, sep: { shown: string; entries: EntryFacts[] } | undefined): number {
    const key = surfaceKey(w.surface);
    const shape = w.caseless ? '' : /^\P{L}*\p{Lu}/u.test(w.surface) ? 'A' : 'a';
    const id = sep ? `${key}|${shape}|${sep.shown}` : `${key}|${shape}`;
    const existing = wordIndex.get(id);
    if (existing !== undefined) return existing;

    const hits = variants(key).flatMap((v) => [
      ...(lemmaIndex.get(v) ?? []),
      ...(formIndex.get(v) ?? []),
    ]);
    const groups = groupEntries([...new Map(hits.map((e) => [e.entryId, e])).values()]);
    const anyFits = groups.some((g) => fitsCase(w, g.lemma));
    const plain = groups.map((g) =>
      candidate(g, !sep && (!anyFits || fitsCase(w, g.lemma)), false),
    );
    const exact = new Set((lemmaIndex.get(key) ?? []).map((e) => e.lemma));
    plain.sort(
      (a, b) =>
        Number(b.likely) - Number(a.likely) ||
        Number(exact.has(b.lemma)) - Number(exact.has(a.lemma)) ||
        (a.rank ?? 1e9) - (b.rank ?? 1e9) ||
        a.lemma.localeCompare(b.lemma, 'de') ||
        (a.article ?? '').localeCompare(b.article ?? ''),
    );
    const suggested = sep ? groupEntries(sep.entries).map((g) => candidate(g, true, true)) : [];
    words.push({
      surface: sep?.shown ?? w.surface.replace(/\u00ad/g, ''),
      candidates: [...suggested, ...plain].slice(0, MAX_CANDIDATES),
      surfaceKnown: ownForms.has(sep ? sep.shown.toLowerCase().replace(' … ', ' ') : key),
      rank: ranks.get(key) ?? null,
    });
    wordIndex.set(id, words.length - 1);
    return words.length - 1;
  }

  const out = sentences.map((s, si) => {
    const separated = new Map<number, { shown: string; entries: EntryFacts[] }>();
    for (const pair of pairs[si]!) {
      const prefix = s.words[pair.prefix]!.surface;
      for (const v of pair.verbs) {
        if (separated.has(v)) continue;
        const verb = s.words[v]!;
        const key = surfaceKey(verb.surface);
        const entries = [
          ...(separableByForm.get(`${key} ${prefix}`) ?? []),
          ...[...(finite.get(key) ?? [])].flatMap(
            (inf) => separableByLemma.get(prefix + inf) ?? [],
          ),
        ].filter((e) => e.normalised.startsWith(prefix));
        if (entries.length === 0) continue;
        const hit = {
          shown: `${verb.surface} … ${prefix}`,
          entries: [...new Map(entries.map((e) => [e.entryId, e])).values()],
        };
        separated.set(v, hit);
        separated.set(pair.prefix, hit);
        break;
      }
    }
    return {
      start: s.start,
      end: s.end,
      words: s.words.map((w, i) => ({
        start: w.start,
        end: w.end,
        word: indexOf(w, separated.get(i)),
      })),
    };
  });
  return {
    sentences: out,
    words,
    dictionaryAvailable,
    frequencyAvailable: ranks.size > 0,
  };
}
