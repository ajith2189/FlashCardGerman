/** Pieces shared by the practice exercises. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { BoosterSetting, UserSettings } from '@gvs/shared';
import { Button, type ButtonProps } from '@/components/ui/button';
import { Alert, Card, PageHeader } from '@/components/ui/card';
import { SelectField } from '@/components/ui/field';
import { useSettings } from '@/lib/auth';
import { useDecks } from '@/lib/decks';

export const textLink = 'inline-flex min-h-11 items-center font-medium text-accent underline';

export function BackLink({
  to = '/practice',
  children = 'Practice',
}: {
  to?: string;
  children?: ReactNode;
}) {
  return (
    <Link to={to} className="inline-flex min-h-11 items-center text-sm text-muted underline">
      ← {children}
    </Link>
  );
}

/** Shows an exercise only while its setting is on; a direct link to one that is off says so. */
export function BoosterGate({
  setting,
  title,
  children,
}: {
  setting: BoosterSetting;
  title: string;
  children: (settings: UserSettings) => ReactNode;
}) {
  const settings = useSettings();
  if (settings.isPending) return <p className="text-muted">Loading…</p>;
  if (settings.isError) return <LoadError error={settings.error} onRetry={settings.refetch} />;
  if (!settings.data[setting])
    return (
      <div>
        <BackLink />
        <PageHeader title={title} />
        <Alert>
          This exercise is switched off. Your earlier results are kept.{' '}
          <Link to="/settings/boosters" className={textLink}>
            Change it in the settings
          </Link>
        </Alert>
      </div>
    );
  return children(settings.data);
}

export function LoadError({ error, onRetry }: { error: Error; onRetry: () => unknown }) {
  return (
    <Alert tone="danger" className="flex flex-wrap items-center justify-between gap-3">
      <span>
        {error instanceof TypeError ? 'There is no connection. Practice needs one.' : error.message}
      </span>
      <Button variant="secondary" onClick={() => onRetry()}>
        Try again
      </Button>
    </Alert>
  );
}

/** Choose a deck and begin. */
export function StartCard({
  deckId,
  onDeck,
  onStart,
  children,
}: {
  deckId: string;
  onDeck: (id: string) => void;
  onStart: () => void;
  children: ReactNode;
}) {
  const decks = useDecks();
  return (
    <Card className="space-y-5">
      <div className="space-y-2">{children}</div>
      <SelectField label="Words from" value={deckId} onChange={(e) => onDeck(e.target.value)}>
        <option value="">All decks</option>
        {decks.data?.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </SelectField>
      <Button size="lg" onClick={onStart}>
        Start
      </Button>
    </Card>
  );
}

export function Progress({ done, total, retry }: { done: number; total: number; retry: boolean }) {
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted">
        {done + 1} of {total}
        {retry && ' · second try, not counted'}
      </p>
      <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-surface-muted">
        <div className="h-full bg-accent" style={{ width: `${(done / total) * 100}%` }} />
      </div>
    </div>
  );
}

/** Moves the focus here whenever `step` changes, so that keyboard and screen reader follow the exercise. */
export function useFocusOn<T extends HTMLElement>(step: unknown) {
  const ref = useRef<T>(null);
  useEffect(() => ref.current?.focus(), [step]);
  return ref;
}

/** A button that takes the focus when it appears. */
export function FocusedButton(props: ButtonProps) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => ref.current?.querySelector('button')?.focus(), []);
  return (
    <span ref={ref} className="contents">
      <Button {...props} />
    </span>
  );
}

/** Milliseconds since `step` last changed. */
export function useStopwatch(step: unknown) {
  const since = useRef(0);
  useEffect(() => {
    since.current = Date.now();
  }, [step]);
  return () => Math.min(Date.now() - since.current, 600_000);
}

/**
 * The steps of a round: every item once, then a summary, then (if wanted) the missed ones again. Only first tries
 * are recorded: an answer given seconds after seeing the solution says nothing about memory.
 */
export function useRound<T>(items: readonly T[]) {
  const [state, setState] = useState({
    queue: items,
    index: 0,
    retry: false,
    missed: [] as T[],
    /** Of the first tries. */
    correct: 0,
  });
  const { queue, index, retry, missed, correct } = state;
  return {
    item: queue[index] as T | undefined,
    index,
    retry,
    missed,
    correct,
    total: items.length,
    length: queue.length,
    /** Changes with every question, also when the missed ones are asked again. */
    step: `${retry ? 'r' : 'f'}${queue.length}-${index}`,
    next: (ok: boolean) =>
      setState((s) => ({
        ...s,
        index: s.index + 1,
        correct: s.correct + (ok && !s.retry ? 1 : 0),
        missed: ok ? s.missed : [...s.missed, s.queue[s.index]!],
      })),
    retryMissed: () =>
      setState((s) => ({ ...s, queue: s.missed, index: 0, retry: true, missed: [] })),
  };
}

export function RoundSummary({
  correct,
  total,
  retry,
  missed,
  pending,
  onRetry,
  onAgain,
}: {
  correct: number;
  total: number;
  retry: boolean;
  missed: { id: string; content: ReactNode }[];
  pending: number;
  onRetry: () => void;
  onAgain: () => void;
}) {
  const heading = useFocusOn<HTMLHeadingElement>(retry);
  return (
    <Card className="space-y-5">
      <h2 ref={heading} tabIndex={-1} className="text-2xl font-semibold focus:outline-none">
        {correct} of {total} right
      </h2>
      {retry && <p className="text-muted">The second try is not counted.</p>}
      {missed.length > 0 ? (
        <section aria-label={retry ? 'Still missed' : 'Missed'} className="space-y-2">
          <h3 className="text-sm font-medium text-muted">{retry ? 'Still missed' : 'Missed'}</h3>
          <ul className="space-y-2">
            {missed.map((m) => (
              <li key={m.id} className="rounded-xl bg-surface-muted px-3 py-2">
                {m.content}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p>{retry ? 'You have now got all of them.' : 'Nothing missed.'}</p>
      )}
      {pending > 0 && (
        <Alert>
          {pending === 1 ? '1 answer is' : `${pending} answers are`} not saved on the server yet.
          They are kept on this device and sent as soon as it can be reached.
        </Alert>
      )}
      <div className="flex flex-wrap gap-3">
        {missed.length > 0 && (
          <Button size="lg" onClick={onRetry}>
            Practise the missed ones again
          </Button>
        )}
        <Button size="lg" variant={missed.length > 0 ? 'secondary' : 'primary'} onClick={onAgain}>
          New round
        </Button>
      </div>
    </Card>
  );
}
