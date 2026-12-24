/**
 * Finds similar spellings without comparing every word with every other. Words that differ in at most k letters share
 * at least one form with at most k letters deleted (the SymSpell idea), so only words that meet in such a form are
 * compared. All sizes are bounded, so a strange word list cannot make the request slow.
 */

export interface SimilarPair {
  /** Indexes into the word list, a < b. */
  a: number;
  b: number;
  distance: number;
}

const MIN_LENGTH = 4;
/** From this length on, two different letters still look alike (lernen / lehren). */
const TWO_LETTERS_FROM = 6;
/** Longer words are only compared at distance 1: their forms with two letters deleted are too many. */
const TWO_LETTERS_TO = 14;
const MAX_LENGTH = 40;
const MAX_BUCKET = 40;
const MAX_COMPARED = 200_000;

/** Optimal string alignment distance (insert, delete, replace, swap neighbours); `max + 1` when it is larger. */
export function editDistance(a: string, b: string, max: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(
        prev[j]! + 1,
        row[j - 1]! + 1,
        prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d = Math.min(d, before[j - 2]! + 1);
      row.push(d);
      if (d < best) best = d;
    }
    if (best > max) return max + 1;
    before = prev;
    prev = row;
  }
  return Math.min(prev[b.length]!, max + 1);
}

/** How many letters two words may differ in to count as similar; 0: these are not compared. */
export function allowedDistance(a: string, b: string): number {
  const [short, long] = a.length <= b.length ? [a.length, b.length] : [b.length, a.length];
  if (short < MIN_LENGTH || long > MAX_LENGTH) return 0;
  return short >= TWO_LETTERS_FROM && long <= TWO_LETTERS_TO && a[0] === b[0] ? 2 : 1;
}

/** Lehrer / Lehrerin is one word with two forms, not a trap. */
const isFeminineForm = (a: string, b: string) => a === `${b}in` || b === `${a}in`;

function deletions(word: string): Set<string> {
  const out = new Set([word]);
  const two = word.length >= TWO_LETTERS_FROM && word.length <= TWO_LETTERS_TO;
  for (let i = 0; i < word.length; i++) {
    const one = word.slice(0, i) + word.slice(i + 1);
    out.add(one);
    if (two) for (let j = i; j < one.length; j++) out.add(one.slice(0, j) + one.slice(j + 1));
  }
  return out;
}

/** `words` are lower-case and unique; put the ones that matter most first (they win when a limit is reached). */
export function similarPairs(words: readonly string[]): SimilarPair[] {
  const buckets = new Map<string, number[]>();
  const compared = new Set<number>();
  const out: SimilarPair[] = [];
  for (const [b, word] of words.entries()) {
    if (word.length < MIN_LENGTH || word.length > MAX_LENGTH) continue;
    for (const form of deletions(word)) {
      const bucket = buckets.get(form);
      if (!bucket) {
        buckets.set(form, [b]);
        continue;
      }
      for (const a of bucket) {
        const key = a * words.length + b;
        if (compared.has(key) || compared.size >= MAX_COMPARED) continue;
        compared.add(key);
        const other = words[a]!;
        const max = allowedDistance(other, word);
        if (max === 0 || isFeminineForm(other, word)) continue;
        const distance = editDistance(other, word, max);
        if (distance > 0 && distance <= max) out.push({ a, b, distance });
      }
      if (bucket.length < MAX_BUCKET) bucket.push(b);
    }
  }
  return out;
}
