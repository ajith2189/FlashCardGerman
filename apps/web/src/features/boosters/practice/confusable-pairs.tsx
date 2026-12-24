import { useState } from 'react';
import { Link } from 'react-router';
import type { ConfusablePair, ConfusableReason, ConfusableWord, UserSettings } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert, Card, PageHeader } from '@/components/ui/card';
import { useConfusables, useSaveConfusable } from './api';
import { BackLink, LoadError, textLink, useFocusOn } from './parts';
import { letterDiff, type Segment } from './text';

const PAGE = 30;
const articleColor = { der: 'text-der', die: 'text-die', das: 'text-das' };

export function MarkedWord({
  word,
  segments,
  colored,
}: {
  word: ConfusableWord;
  segments?: Segment[];
  colored: boolean;
}) {
  return (
    <span lang="de" className="font-semibold break-words">
      {word.article && (
        <>
          <span className={colored ? articleColor[word.article] : undefined}>
            {word.article}
          </span>{' '}
        </>
      )}
      {segments
        ? segments.map((s, i) =>
            s.differs ? (
              <mark
                key={i}
                className="rounded-sm bg-warning-soft text-inherit underline decoration-2 underline-offset-4"
              >
                {s.text}
              </mark>
            ) : (
              <span key={i}>{s.text}</span>
            ),
          )
        : word.german}
    </span>
  );
}

function reasonText(reason: ConfusableReason, pair: ConfusablePair) {
  const name = (id: string) => (id === pair.a.noteId ? pair.a : pair.b).german;
  switch (reason.type) {
    case 'mixed-up':
      return `You typed “${name(reason.answeredNoteId)}” for “${name(reason.askedNoteId)}” ${
        reason.times === 1 ? 'once' : `${reason.times} times`
      }.`;
    case 'similar':
      return `Similar spelling: ${reason.distance === 1 ? 'one letter is' : `${reason.distance} letters are`} different.`;
    case 'two-articles':
      return 'Same spelling, but the article changes the meaning.';
    case 'false-friend':
      return `“${name(reason.noteId)}” looks like the English “${reason.english}”, but does not mean it.`;
    case 'saved':
      return 'You wrote a note about these two.';
  }
}

export function ConfusablePairs({ settings }: { settings: UserSettings }) {
  const [limit, setLimit] = useState(PAGE);
  const list = useConfusables(limit);
  const [message, setMessage] = useState('');
  const status = useFocusOn<HTMLParagraphElement>(message);

  const title = (p: ConfusablePair) => `${p.a.german} / ${p.b.german}`;
  return (
    <div className="space-y-4">
      <BackLink />
      <PageHeader
        title="Confusable words"
        description="Words of yours that you mix up, or that look alike."
      />
      <p
        ref={status}
        tabIndex={-1}
        role="status"
        className={message ? 'rounded-xl bg-accent-soft px-4 py-3 text-sm' : 'sr-only'}
      >
        {message}
      </p>
      {list.isPending ? (
        <p className="text-muted">Loading…</p>
      ) : list.isError ? (
        <LoadError error={list.error} onRetry={list.refetch} />
      ) : (
        <>
          {list.data.pairs.length === 0 ? (
            <Alert>
              No confusable words found. Pairs appear when you type one of your words for another,
              or when two of your words are spelled alike.
            </Alert>
          ) : (
            <>
              <Link to="/practice/confusables/quiz" className={textLink}>
                Exercise: which one fits?
              </Link>
              <ul className="space-y-4">
                {list.data.pairs.map((p) => (
                  <li key={p.a.noteId + p.b.noteId}>
                    <PairCard
                      pair={p}
                      settings={settings}
                      onDismissed={() =>
                        setMessage(`“${title(p)}” is hidden. You find it at the end of the page.`)
                      }
                    />
                  </li>
                ))}
              </ul>
              {list.data.total > list.data.pairs.length && (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-sm text-muted">
                    {list.data.pairs.length} of {list.data.total} pairs, the most useful first
                  </span>
                  {limit < 200 && (
                    <Button
                      variant="secondary"
                      loading={list.isPlaceholderData}
                      onClick={() => setLimit((l) => Math.min(l + PAGE, 200))}
                    >
                      Show more
                    </Button>
                  )}
                </div>
              )}
            </>
          )}
          {list.data.dismissed.length > 0 && (
            <details className="rounded-card bg-surface px-5 shadow-card">
              <summary className="flex min-h-14 cursor-pointer items-center font-medium">
                Hidden pairs ({list.data.dismissed.length})
              </summary>
              <ul className="space-y-2 pb-4">
                {list.data.dismissed.map((p) => (
                  <HiddenPair
                    key={p.a.noteId + p.b.noteId}
                    pair={p}
                    title={title(p)}
                    onRestored={() => setMessage(`“${title(p)}” is shown again.`)}
                  />
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}

const ids = (p: ConfusablePair) => ({ noteAId: p.a.noteId, noteBId: p.b.noteId });

function HiddenPair({
  pair,
  title,
  onRestored,
}: {
  pair: ConfusablePair;
  title: string;
  onRestored: () => void;
}) {
  const save = useSaveConfusable();
  return (
    <li className="flex flex-wrap items-center justify-between gap-3">
      <span lang="de">{title}</span>
      <Button
        variant="secondary"
        loading={save.isPending}
        aria-label={`Show ${title} again`}
        onClick={() =>
          save.mutate(
            { ...ids(pair), contrastNote: pair.contrastNote, dismissed: false },
            { onSuccess: onRestored },
          )
        }
      >
        Show again
      </Button>
      {save.error && <Alert tone="danger">{save.error.message}</Alert>}
    </li>
  );
}

function PairCard({
  pair,
  settings,
  onDismissed,
}: {
  pair: ConfusablePair;
  settings: UserSettings;
  onDismissed: () => void;
}) {
  const save = useSaveConfusable();
  const [text, setText] = useState(pair.contrastNote ?? '');
  const [a, b] = letterDiff(pair.a.german, pair.b.german);
  const changed = text.trim() !== (pair.contrastNote ?? '');
  const title = `${pair.a.german} / ${pair.b.german}`;
  return (
    <Card className="space-y-4">
      <ul className="space-y-1 text-sm text-muted">
        {pair.reasons.map((r, i) => (
          <li key={i}>{reasonText(r, pair)}</li>
        ))}
      </ul>
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          { word: pair.a, segments: a },
          { word: pair.b, segments: b },
        ].map(({ word, segments }) => (
          <section
            key={word.noteId}
            aria-label={word.german}
            className="min-w-0 space-y-2 rounded-xl bg-surface-muted p-4"
          >
            <h2 className="text-2xl">
              <Link to={`/notes/${word.noteId}`} className="inline-flex min-h-11 items-center">
                <span>
                  <MarkedWord word={word} segments={segments} colored={settings.articleColors} />
                </span>
              </Link>
            </h2>
            <p>{word.english}</p>
            {word.lapses > 0 && (
              <p className="text-sm text-muted">
                Forgotten {word.lapses === 1 ? 'once' : `${word.lapses} times`} in reviews
              </p>
            )}
            {word.examples.map((e, i) => (
              <div key={i} className="text-sm">
                <p lang="de">{e.german}</p>
                <p className="text-muted">{e.english}</p>
                {e.licence && (
                  <p className="text-xs text-muted">
                    {[e.author, e.licence].filter(Boolean).join(', ')}
                  </p>
                )}
              </div>
            ))}
          </section>
        ))}
      </div>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ ...ids(pair), contrastNote: text.trim() || null, dismissed: false });
        }}
      >
        <label className="block space-y-1.5">
          <span className="block text-sm font-medium">Your note: how do you tell them apart?</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={2}
            maxLength={1000}
            className="block w-full rounded-xl border border-control bg-surface px-3.5 py-2.5 text-base"
          />
        </label>
        {save.error && <Alert tone="danger">{save.error.message}</Alert>}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={!changed} loading={save.isPending}>
            Save note
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={save.isPending}
            aria-label={`Hide ${title}`}
            onClick={() =>
              save.mutate(
                // A note that is still being written is kept with the pair.
                { ...ids(pair), contrastNote: text.trim() || null, dismissed: true },
                { onSuccess: onDismissed },
              )
            }
          >
            Not a problem for me
          </Button>
        </div>
      </form>
    </Card>
  );
}
