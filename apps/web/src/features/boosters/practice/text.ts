/** Text comparison for the practice exercises. Pure. */
import type { ConfusablePair, ConfusableWord } from '@gvs/shared';

/* ---- listening: what was typed against the sentence ---- */

export interface CheckedWord {
  text: string;
  ok: boolean;
}
export interface SentenceCheck {
  correct: boolean;
  typed: CheckedWord[];
  expected: CheckedWord[];
}

const ASCII: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };

/** Lower case, letters and digits only ("Geht's" = "gehts", "E-Mail" = "email"). */
const keyOf = (word: string) =>
  word
    .normalize('NFC')
    .toLocaleLowerCase('de')
    .replace(/[^\p{L}\p{N}]/gu, '');

/** With `ascii`, ae/oe/ue/ss count as ä/ö/ü/ß, letter by letter. The other way round is a mistake. */
export function sameWord(expected: string, typed: string, ascii: boolean): boolean {
  if (expected === typed) return true;
  if (!ascii) return false;
  let at = 0;
  for (const letter of expected) {
    if (typed.startsWith(letter, at)) at += letter.length;
    else if (ASCII[letter] && typed.startsWith(ASCII[letter], at)) at += 2;
    else return false;
  }
  return at === typed.length;
}

/** Marks which words are right. Case, punctuation and extra spaces do not matter. */
export function checkSentence(expected: string, typed: string, ascii: boolean): SentenceCheck {
  const split = (s: string) =>
    s
      .normalize('NFC')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((text) => ({ text, key: keyOf(text) }));
  const e = split(expected);
  const t = split(typed);
  // A lone dash or quotation mark is not a word: it is shown, but not compared.
  const eWords = e.filter((w) => w.key);
  const tWords = t.filter((w) => w.key);

  // Longest run of words in the right order.
  const best = Array.from({ length: eWords.length + 1 }, () =>
    new Array<number>(tWords.length + 1).fill(0),
  );
  const same = (i: number, j: number) => sameWord(eWords[i]!.key, tWords[j]!.key, ascii);
  for (let i = eWords.length - 1; i >= 0; i--)
    for (let j = tWords.length - 1; j >= 0; j--)
      best[i]![j] = same(i, j)
        ? best[i + 1]![j + 1]! + 1
        : Math.max(best[i + 1]![j]!, best[i]![j + 1]!);
  const right = new Set<object>();
  for (let i = 0, j = 0; i < eWords.length && j < tWords.length;) {
    if (same(i, j)) {
      right.add(eWords[i++]!);
      right.add(tWords[j++]!);
    } else if (best[i + 1]![j]! >= best[i]![j + 1]!) i++;
    else j++;
  }
  const mark = (words: typeof e) =>
    words.map((w) => ({ text: w.text, ok: !w.key || right.has(w) }));
  return {
    correct:
      eWords.length > 0 &&
      eWords.length === tWords.length &&
      right.size === eWords.length + tWords.length,
    typed: mark(t),
    expected: mark(e),
  };
}

/* ---- confusable pairs ---- */

export interface Segment {
  text: string;
  differs: boolean;
}

/** Both words with the letters they do not share marked. Words with little in common are not marked at all. */
export function letterDiff(a: string, b: string): [Segment[], Segment[]] {
  const [x, y] = [[...a.normalize('NFC')], [...b.normalize('NFC')]];
  const eq = (i: number, j: number) =>
    x[i]!.toLocaleLowerCase('de') === y[j]!.toLocaleLowerCase('de');
  const best = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      best[i]![j] = eq(i, j)
        ? best[i + 1]![j + 1]! + 1
        : Math.max(best[i + 1]![j]!, best[i]![j + 1]!);
  const plain = (s: string): Segment[] => [{ text: s, differs: false }];
  if (best[0]![0]! < Math.max(x.length, y.length) / 2) return [plain(a), plain(b)];
  const out: [Segment[], Segment[]] = [[], []];
  const push = (side: 0 | 1, letter: string, differs: boolean) => {
    const last = out[side].at(-1);
    if (last?.differs === differs) last.text += letter;
    else out[side].push({ text: letter, differs });
  };
  let [i, j] = [0, 0];
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && eq(i, j)) {
      push(0, x[i++]!, false);
      push(1, y[j++]!, false);
    } else if (j >= y.length || (i < x.length && best[i + 1]![j]! >= best[i]![j + 1]!))
      push(0, x[i++]!, true);
    else push(1, y[j++]!, true);
  }
  return out;
}

export interface FitQuestion {
  pair: ConfusablePair;
  target: ConfusableWord;
  options: [ConfusableWord, ConfusableWord];
  /** A sentence with a gap, or null: then the English meaning is the question. */
  gap: { text: string; english: string; author: string | null; licence: string | null } | null;
}

export const GAP = '_____';

/** The sentence with every use of the word replaced; null when the exact form does not occur. */
export function gapFor(word: string, sentence: string): string | null {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const uses = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'gu');
  const out = sentence.replace(uses, GAP);
  return out === sentence ? null : out;
}

const meanings = (english: string) =>
  english
    .toLowerCase()
    .split(/[;,/]/)
    .map((m) => m.replace(/^\s*(to|a|an|the) /, '').trim())
    .filter(Boolean);

/** One question per pair. Pairs whose meanings overlap are left out: both words could be right. */
export function buildQuestions(
  pairs: readonly ConfusablePair[],
  limit: number,
  random: () => number = Math.random,
): FitQuestion[] {
  const out: FitQuestion[] = [];
  for (const pair of pairs) {
    if (out.length >= limit) break;
    const bMeanings = meanings(pair.b.english);
    if (meanings(pair.a.english).some((m) => bMeanings.includes(m))) continue;
    const target = random() < 0.5 ? pair.a : pair.b;
    const sameSpelling = pair.a.german === pair.b.german;
    const gap = sameSpelling
      ? null
      : (target.examples
          .map((e) => ({ ...e, text: gapFor(target.german, e.german) }))
          .find((e) => e.text !== null) ?? null);
    out.push({
      pair,
      target,
      options: random() < 0.5 ? [pair.a, pair.b] : [pair.b, pair.a],
      gap: gap && {
        text: gap.text!,
        english: gap.english,
        author: gap.author,
        licence: gap.licence,
      },
    });
  }
  return out;
}
