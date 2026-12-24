import { readerStatus } from '@gvs/shared';
import type { ReaderAnalysis, ReaderStatus, ReaderWord } from '@gvs/shared';

/** Words up to this place in the frequency list count as very common. */
export const COMMON_RANK = 500;

export type Mark = ReaderStatus | 'common';

/** One occurrence of a word. `index` counts through the whole text. */
export interface Token {
  index: number;
  start: number;
  end: number;
  word: number;
}
export interface Sentence {
  start: number;
  end: number;
  tokens: Token[];
}
export interface Paragraph {
  sentences: Sentence[];
}

/** Sentences grouped into the paragraphs of the original text. */
export function toParagraphs(text: string, analysis: ReaderAnalysis): Paragraph[] {
  const out: Paragraph[] = [];
  let index = 0;
  let end = 0;
  for (const s of analysis.sentences) {
    const sentence: Sentence = {
      start: s.start,
      end: s.end,
      tokens: s.words.map((w) => ({ ...w, index: index++ })),
    };
    if (out.length === 0 || text.slice(end, s.start).includes('\n'))
      out.push({ sentences: [sentence] });
    else out.at(-1)!.sentences.push(sentence);
    end = s.end;
  }
  return out;
}

export function markOf(word: ReaderWord, hideCommon: boolean): Mark {
  const status = readerStatus(word);
  if (status === 'known' || !hideCommon) return status;
  const ranks = [word.rank, ...word.candidates.filter((c) => c.likely).map((c) => c.rank)].filter(
    (r) => r !== null,
  );
  return ranks.length > 0 && Math.min(...ranks) <= COMMON_RANK ? 'common' : status;
}
export const isMarked = (m: Mark | undefined) =>
  m === 'unknown' || m === 'ambiguous' || m === 'missing';

/** The next (or previous) marked occurrence after `from`, going round at the end. */
export function findMarked(
  tokens: Token[],
  marks: Mark[],
  from: number,
  step: 1 | -1,
): number | null {
  for (let i = 1; i <= tokens.length; i++) {
    const at = (((from + step * i) % tokens.length) + tokens.length) % tokens.length;
    if (isMarked(marks[tokens[at]!.word])) return at;
  }
  return null;
}
