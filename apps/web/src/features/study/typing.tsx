import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import type { TypingResult, Verdict } from '@/lib/study/typing';
import { cn } from '@/lib/cn';
import { useKeepVisible } from './use-keep-visible';

/** The field for the German answer, below the question. Sending it shows the back; it never rates the card. */
export function TypingForm({
  label,
  hint,
  value,
  onChange,
  onCheck,
}: {
  label: string;
  hint?: string | undefined;
  value: string;
  onChange: (value: string) => void;
  onCheck: () => void;
}) {
  const form = useRef<HTMLFormElement>(null);
  const covered = useKeepVisible(form);
  useEffect(() => {
    form.current?.querySelector('input')?.focus({ preventScroll: true });
  }, []);
  return (
    <>
      <form
        ref={form}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onCheck();
        }}
        className="space-y-1.5"
      >
        <label htmlFor="typed-answer" className="block text-sm font-medium">
          {label}
        </label>
        <div className="flex gap-2">
          {/* The answer is what is trained, so the browser must not complete, correct or capitalise it. */}
          <input
            id="typed-answer"
            lang="de"
            type="text"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            maxLength={500}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="done"
            aria-describedby={hint ? 'typed-answer-hint' : undefined}
            className="block min-h-14 w-full min-w-0 rounded-xl border border-control bg-surface px-3.5 text-xl text-text focus-visible:border-accent"
          />
          <Button type="submit" size="lg" disabled={!value.trim()}>
            Check
          </Button>
        </div>
        {hint && (
          <p id="typed-answer-hint" className="text-sm text-muted">
            {hint}
          </p>
        )}
      </form>
      {covered > 0 && <div aria-hidden style={{ height: covered }} />}
    </>
  );
}

const heading: Record<Verdict, { icon: string; text: string; tone: string }> = {
  correct: { icon: '✓', text: 'Correct', tone: 'border-accent bg-accent-soft' },
  article: { icon: '≈', text: 'Right word, wrong article', tone: 'border-warning bg-warning-soft' },
  spelling: {
    icon: '≈',
    text: 'Almost: a small spelling mistake',
    tone: 'border-warning bg-warning-soft',
  },
  wrong: { icon: '✗', text: 'Not this word', tone: 'border-danger bg-danger-soft' },
};

export function verdictText(r: TypingResult): string {
  if (r.verdict === 'article' && r.article === 'missing')
    return 'Right word, the article is missing';
  if (r.otherForm) return 'Right word, but the sentence needs another form';
  return heading[r.verdict].text;
}

/** The verdict on a typed answer, with the differences letter by letter (struck through / underlined, not by colour). */
export function TypingVerdict({ result }: { result: TypingResult }) {
  const { icon, tone } = heading[result.verdict];
  return (
    <section aria-label="Your typed answer" className={cn('rounded-xl border p-3', tone)}>
      <p className="font-semibold">
        <span aria-hidden>{icon} </span>
        {verdictText(result)}
      </p>
      {result.verdict !== 'correct' && (
        <>
          <p className="mt-1">
            You typed: <span lang="de">{result.typed}</span>
          </p>
          <p>
            <span aria-hidden>Changes: </span>
            <span lang="de" aria-hidden className="text-lg tracking-wide">
              {result.diff.map((d, i) =>
                d.kind === 'same' ? (
                  <span key={i}>{d.text}</span>
                ) : d.kind === 'extra' ? (
                  <del key={i} className="text-danger decoration-2">
                    {d.text}
                  </del>
                ) : (
                  <ins key={i} className="font-bold decoration-2 underline-offset-4">
                    {d.text}
                  </ins>
                ),
              )}
            </span>
            {/* Letters read out one by one do not help; the whole answer does. */}
            <span className="sr-only">
              The answer is <span lang="de">{result.expected}</span>
            </span>
          </p>
          {result.article === 'wrong' && result.verdict === 'spelling' && (
            <p className="text-sm">The article is wrong too.</p>
          )}
          {result.article === 'missing' && result.verdict === 'spelling' && (
            <p className="text-sm">The article is missing too.</p>
          )}
        </>
      )}
      {result.smallNoun && (
        <p className="text-sm text-muted">Remember: German nouns start with a capital letter.</p>
      )}
    </section>
  );
}
