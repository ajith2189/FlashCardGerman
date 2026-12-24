import { memo, useCallback } from 'react';
import type { KeyboardEvent, MouseEvent } from 'react';
import { cn } from '@/lib/cn';
import type { Mark, Paragraph, Sentence } from './reader-model';

export const wordId = (index: number) => `reader-word-${index}`;

/** The kind of line differs, not only the colour. */
export const markClass: Record<Mark, string> = {
  known: '',
  common: '',
  unknown:
    'bg-accent-soft bg-clip-content underline decoration-accent decoration-solid decoration-2 underline-offset-4',
  ambiguous: 'underline decoration-warning decoration-dashed decoration-2 underline-offset-4',
  missing: 'underline decoration-muted decoration-dotted decoration-2 underline-offset-4',
};
export const markLabel: Record<Mark, string> = {
  known: 'in your decks',
  common: 'very common word',
  unknown: 'not in your decks',
  ambiguous: 'unclear: several possible words, or only one of them is in your decks',
  missing: 'not in the dictionary',
};

/** One sentence. Memoised, so choosing a word redraws two sentences and not a text of 3,000 words. */
const SentenceView = memo(function SentenceView({
  text,
  sentence,
  marks,
  current,
  selected,
}: {
  text: string;
  sentence: Sentence;
  marks: Mark[];
  /** The one word that Tab reaches, or -1 when it is in another sentence. */
  current: number;
  selected: number;
}) {
  const parts: React.ReactNode[] = [];
  let at = sentence.start;
  for (const t of sentence.tokens) {
    if (t.start > at) parts.push(text.slice(at, t.start));
    const mark = marks[t.word]!;
    parts.push(
      <button
        key={t.index}
        id={wordId(t.index)}
        type="button"
        data-word={t.index}
        data-mark={mark}
        tabIndex={t.index === current ? 0 : -1}
        aria-describedby={mark === 'common' ? undefined : `reader-mark-${mark}`}
        aria-current={t.index === selected || undefined}
        className={cn(
          'inline cursor-pointer py-2 hover:bg-surface-muted',
          markClass[mark],
          t.index === selected && 'rounded-sm outline-2 outline-offset-1 outline-focus',
        )}
      >
        {text.slice(t.start, t.end)}
      </button>,
    );
    at = t.end;
  }
  parts.push(text.slice(at, sentence.end));
  return (
    <span data-start={sentence.start} className="scroll-mt-28">
      {parts}
    </span>
  );
});

export function ReaderText({
  text,
  paragraphs,
  marks,
  count,
  current,
  selected,
  onFocusWord,
  onSelect,
}: {
  text: string;
  paragraphs: Paragraph[];
  marks: Mark[];
  count: number;
  current: number;
  selected: number;
  onFocusWord: (index: number) => void;
  onSelect: (index: number) => void;
}) {
  const indexOf = (target: EventTarget) => {
    const el = (target as HTMLElement).closest<HTMLElement>('[data-word]');
    return el ? Number(el.dataset.word) : -1;
  };
  const onClick = useCallback(
    (e: MouseEvent) => {
      const i = indexOf(e.target);
      if (i >= 0) onSelect(i);
    },
    [onSelect],
  );
  const onKeyDown = (e: KeyboardEvent) => {
    const i = indexOf(e.target);
    if (i < 0 || e.ctrlKey || e.metaKey || e.altKey) return;
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: count - 1 }[e.key];
    if (to === undefined || to < 0 || to >= count) return;
    e.preventDefault();
    onFocusWord(to);
    document.getElementById(wordId(to))?.focus();
  };
  const inside = (s: Sentence, i: number) =>
    s.tokens.length > 0 && i >= s.tokens[0]!.index && i <= s.tokens.at(-1)!.index ? i : -1;

  return (
    <div
      lang="de"
      role="group"
      aria-label="Your text. Use the left and right arrow keys to move from word to word."
      className="space-y-4 text-lg leading-7 break-words"
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      {paragraphs.map((p) => (
        <p key={p.sentences[0]!.start}>
          {p.sentences.map((s, i) => (
            <span key={s.start}>
              {i > 0 && ' '}
              <SentenceView
                text={text}
                sentence={s}
                marks={marks}
                current={inside(s, current)}
                selected={inside(s, selected)}
              />
            </span>
          ))}
        </p>
      ))}
    </div>
  );
}
