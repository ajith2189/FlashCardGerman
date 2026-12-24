/** Checks a typed German answer. Pure; the result is only a hint, the user rates the card. */
import type { Article, Rating, StudyCard } from '@gvs/shared';

export type Verdict = 'correct' | 'article' | 'spelling' | 'wrong';

/** `extra`: typed but not in the answer. `missing`: in the answer but not typed. */
export interface DiffPart {
  kind: 'same' | 'extra' | 'missing';
  text: string;
}

export interface TypingResult {
  typed: string;
  expected: string;
  verdict: Verdict;
  article: 'missing' | 'wrong' | null;
  /** A noun typed with a small first letter. Pointed out, not counted as wrong. */
  smallNoun: boolean;
  /** The right word, but the sentence needs another form of it. */
  otherForm: boolean;
  diff: DiffPart[];
}

export interface Expected {
  word: string;
  article: Article | null;
  noun: boolean;
  /** Other forms of the same word (gap cards). */
  forms: readonly string[];
}

const ASCII: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };
const lower = (s: string) => s.toLocaleLowerCase('de');

/** Single spaces, no punctuation: "rufe … an" is "rufe an". */
const plain = (s: string) =>
  s
    .normalize('NFC')
    .replace(/[.,;:!?…"„“”»«_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Edit distance (swapped neighbours count once) and the steps behind it. Capital letters are ignored; with
 * `acceptAscii`, "ae" for "ä" costs nothing, but not the other way round.
 */
export function align(
  typed: string,
  expected: string,
  acceptAscii: boolean,
): { distance: number; diff: DiffPart[] } {
  const t = [...typed];
  const e = [...expected];
  const tl = t.map(lower);
  const el = e.map(lower);
  type Step = { cost: number; i: number; j: number };
  const best: Step[][] = [];
  for (let i = 0; i <= t.length; i++) {
    best.push([]);
    for (let j = 0; j <= e.length; j++) {
      const options: Step[] = [];
      const from = (di: number, dj: number, cost: number) =>
        options.push({ cost: best[i - di]![j - dj]!.cost + cost, i: i - di, j: j - dj });
      if (i === 0 && j === 0) options.push({ cost: 0, i: 0, j: 0 });
      if (i > 0 && j > 0) from(1, 1, tl[i - 1] === el[j - 1] ? 0 : 1);
      if (acceptAscii && i > 1 && j > 0 && ASCII[el[j - 1]!] === tl[i - 2]! + tl[i - 1]!)
        from(2, 1, 0);
      if (i > 1 && j > 1 && tl[i - 1] === el[j - 2] && tl[i - 2] === el[j - 1]) from(2, 2, 1);
      if (i > 0) from(1, 0, 1);
      if (j > 0) from(0, 1, 1);
      best[i]!.push(options.reduce((a, b) => (b.cost < a.cost ? b : a)));
    }
  }

  const steps: DiffPart[][] = [];
  for (let i = t.length, j = e.length; i > 0 || j > 0;) {
    const now = best[i]![j]!;
    const [a, b] = [t.slice(now.i, i).join(''), e.slice(now.j, j).join('')];
    steps.unshift(
      now.cost === best[now.i]![now.j]!.cost
        ? [{ kind: 'same', text: b }]
        : [
            { kind: 'extra' as const, text: a },
            { kind: 'missing' as const, text: b },
          ].filter((p) => p.text),
    );
    [i, j] = [now.i, now.j];
  }
  return { distance: best[t.length]![e.length]!.cost, diff: merge(steps.flat()) };
}

/** Joins neighbours of one kind; between two unchanged stretches, what was typed comes before what was missing. */
function merge(parts: DiffPart[]): DiffPart[] {
  const out: DiffPart[] = [];
  let extra = '';
  let missing = '';
  const flush = () => {
    if (extra) out.push({ kind: 'extra', text: extra });
    if (missing) out.push({ kind: 'missing', text: missing });
    extra = missing = '';
  };
  for (const p of parts) {
    if (p.kind === 'extra') extra += p.text;
    else if (p.kind === 'missing') missing += p.text;
    else {
      flush();
      const last = out[out.length - 1];
      if (last?.kind === 'same') last.text += p.text;
      else out.push({ ...p });
    }
  }
  flush();
  return out;
}

/** How many wrong letters still count as a spelling mistake. In short words one letter is often another word. */
const tolerance = (length: number) =>
  length <= 2 ? 0 : length <= 6 ? 1 : length <= 11 ? 2 : Math.max(3, Math.floor(length / 10));

export function checkTyped(input: string, answer: Expected, acceptAscii: boolean): TypingResult {
  const typed = plain(input);
  const word = plain(answer.word);
  const expected = answer.article ? `${answer.article} ${word}` : word;

  let typedWord = typed;
  let article: TypingResult['article'] = null;
  if (answer.article) {
    const m = /^(der|die|das|eine?)\s+(.+)$/i.exec(typed);
    if (m) typedWord = m[2]!;
    const given = m && !/^ein/i.test(m[1]!) ? lower(m[1]!) : null;
    article = given === null ? 'missing' : given === answer.article ? null : 'wrong';
  }

  const { distance } = align(typedWord, word, acceptAscii);
  const otherForm =
    distance > 0 &&
    answer.forms.some((f) => align(typedWord, plain(f), acceptAscii).distance === 0);
  const verdict: Verdict =
    distance === 0
      ? article
        ? 'article'
        : 'correct'
      : otherForm || distance <= tolerance([...word].length)
        ? 'spelling'
        : 'wrong';
  const first = typedWord.charAt(0);
  return {
    typed,
    expected,
    verdict,
    article: verdict === 'wrong' ? null : article,
    smallNoun: answer.noun && verdict !== 'wrong' && first !== '' && first === lower(first),
    otherForm,
    diff: align(typed, expected, acceptAscii).diff,
  };
}

/** What has to be typed for this card, or null when it is not a card to type. */
export function expectedAnswer(card: StudyCard): Expected | null {
  const { note, cloze } = card;
  const noun = note.wordType === 'noun';
  if (card.direction === 'en_to_de')
    return { word: note.german, article: note.article, noun, forms: [] };
  if (card.direction === 'cloze' && cloze) {
    const gaps = cloze.gaps.map((g) => cloze.text.slice(g.start, g.end));
    // The same word twice is typed once; the two parts of a separated verb are typed one after the other.
    const word = new Set(gaps.map(lower)).size === 1 ? gaps[0]! : gaps.join(' ');
    const forms = [note.german, note.plural, note.infinitive].filter((f): f is string => !!f);
    return { word, article: null, noun, forms };
  }
  return null;
}

/** Only a suggestion: it is shown on the button and never sent by itself. */
export const suggestedRating: Record<Verdict, Rating> = {
  correct: 'good',
  article: 'hard',
  spelling: 'hard',
  wrong: 'again',
};
