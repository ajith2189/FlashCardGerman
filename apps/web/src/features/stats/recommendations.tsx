import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { CATEGORIES } from '@gvs/shared';
import { Alert, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { GermanNoun } from '@/components/ui/article';
import { SelectField } from '@/components/ui/field';
import { useSettings } from '@/lib/auth';
import { useDecks } from '@/lib/decks';
import { Chip } from '@/features/decks/note-card';
import { useRecommendations, useWordPicture, type RecommendationItem } from './api';

export function Recommendations() {
  const [category, setCategory] = useState('');
  const [chosenDeck, setChosenDeck] = useState('');
  const decks = useDecks();
  const deck = decks.data?.find((d) => d.id === chosenDeck) ?? decks.data?.[0];
  const { list, refine, add, dismiss } = useRecommendations(category);
  const data = list.data;
  const busy = list.isFetching || refine.isPending;

  return (
    <div className="space-y-5">
      <p className="text-muted">
        Ideas for your next words, chosen from your decks, your review history and how frequent a
        word is. Nothing is added unless you tap Add.
      </p>
      <Card className="flex flex-wrap items-end gap-4">
        <SelectField
          label="Topic"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="min-w-52 flex-1"
        >
          <option value="">All topics</option>
          {CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </SelectField>
        <SelectField
          label="Add to deck"
          value={deck?.id ?? ''}
          onChange={(e) => setChosenDeck(e.target.value)}
          disabled={!deck}
          className="min-w-52 flex-1"
        >
          {!deck && <option value="">{decks.isPending ? 'Loading…' : 'No deck'}</option>}
          {decks.data?.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </SelectField>
        <Button variant="secondary" onClick={() => list.refetch()} loading={list.isRefetching}>
          Show new ideas
        </Button>
        {data?.aiAvailable && (
          <Button variant="secondary" onClick={() => refine.mutate()} loading={refine.isPending}>
            Sort with AI
          </Button>
        )}
      </Card>
      {data?.aiAvailable && (
        <p className="text-sm text-muted">
          “Sort with AI” sends these candidate words, your level and your topics to the configured
          AI provider and uses one of your daily AI requests. It only changes the order.
        </p>
      )}
      {decks.data?.length === 0 && (
        <Alert>
          You need a deck before you can add a word.{' '}
          <Link to="/decks" className="inline-flex min-h-11 items-center font-medium underline">
            Create a deck
          </Link>
        </Alert>
      )}
      {refine.error && <Alert tone="danger">{refine.error.message}</Alert>}
      {data?.aiNotice && <Alert tone="warning">{data.aiNotice}</Alert>}
      {data?.aiUsed && <Alert tone="success">Sorted by AI. Facts and reasons are unchanged.</Alert>}

      {list.isPending && (
        <p role="status" className="text-muted">
          Looking for words…
        </p>
      )}
      {list.isError && (
        <Alert tone="danger" className="flex flex-wrap items-center justify-between gap-3">
          <span>The ideas could not be loaded. {list.error.message}</span>
          <Button variant="secondary" onClick={() => list.refetch()}>
            Try again
          </Button>
        </Alert>
      )}
      {data && !data.dictionaryReady && (
        <Alert>
          No dictionary has been imported yet. Articles, plurals and meanings only come from the
          dictionary, so no word can be suggested until an administrator imports it.
        </Alert>
      )}
      {data?.dictionaryReady && !data.frequencyReady && (
        <Alert>
          No word-frequency list has been imported yet, so only topic words are suggested and their
          level is unknown.
        </Alert>
      )}
      {data?.dictionaryReady && data.items.length === 0 && (
        <Alert>No new words found{category ? ' for this topic. Try another one.' : '.'}</Alert>
      )}
      {data && data.items.length > 0 && (
        <ul className="grid gap-4 md:grid-cols-2" aria-label="Word ideas" aria-busy={busy}>
          {data.items.map((item) => (
            <li key={item.id}>
              <Idea
                item={item}
                deckName={deck?.name}
                pending={
                  add.isPending && add.variables.id === item.id
                    ? 'add'
                    : dismiss.isPending && dismiss.variables === item.id
                      ? 'dismiss'
                      : undefined
                }
                error={
                  add.isError && add.variables.id === item.id
                    ? add.error.message
                    : dismiss.isError && dismiss.variables === item.id
                      ? dismiss.error.message
                      : undefined
                }
                onAdd={() => deck && add.mutate({ id: item.id, deckId: deck.id })}
                onDismiss={() => dismiss.mutate(item.id)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Idea({
  item,
  deckName,
  pending,
  error,
  onAdd,
  onDismiss,
}: {
  item: RecommendationItem;
  deckName?: string;
  pending?: 'add' | 'dismiss';
  error?: string;
  onAdd: () => void;
  onDismiss: () => void;
}) {
  const settings = useSettings();
  const handled = item.status !== 'open';
  const done = useRef<HTMLParagraphElement>(null);
  const wasOpen = useRef(!handled);
  useEffect(() => {
    // The buttons disappear once the word is handled: keep keyboard and screen-reader users in place.
    if (handled && wasOpen.current) done.current?.focus();
    wasOpen.current = !handled;
  }, [handled]);
  const word = item.article ? `${item.article} ${item.german}` : item.german;

  return (
    <Card className="flex h-full flex-col gap-3">
      <Picture
        english={item.english}
        enabled={item.wordType === 'noun' && settings.data?.showImages === true}
      />
      <div>
        <h3 className="text-2xl">
          {item.article ? (
            <GermanNoun
              article={item.article}
              word={item.german}
              colored={settings.data?.articleColors ?? true}
            />
          ) : (
            <span lang="de" className="font-semibold">
              {item.german}
            </span>
          )}
        </h3>
        {item.wordType === 'noun' && (
          <p className="text-sm text-muted">
            {item.plural ? (
              <>
                Plural: <span lang="de">{item.plural}</span>
              </>
            ) : (
              'The dictionary lists no plural.'
            )}
          </p>
        )}
        <p className="mt-1 text-lg">{item.english}</p>
      </div>
      <p className="flex flex-wrap gap-2">
        <Chip>{item.category}</Chip>
        <Chip>
          {item.cefrLevel
            ? `${item.cefrLevel}${item.cefrEstimated ? ' (estimated)' : ''}`
            : 'Level unknown'}
        </Chip>
      </p>
      <p className="text-sm">{item.reason}</p>
      <p className="text-xs text-muted">
        Article, plural and meaning:{' '}
        <a href={item.source.url} target="_blank" rel="noreferrer" className="underline">
          {item.source.name}
        </a>
        , {item.source.licence}
      </p>
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="mt-auto flex min-h-11 items-center gap-3">
        {handled ? (
          <p ref={done} tabIndex={-1} role="status" className="font-medium">
            {item.status === 'added'
              ? '✓ In your decks'
              : 'Dismissed. It will not be suggested again.'}
          </p>
        ) : (
          <>
            <Button
              onClick={onAdd}
              loading={pending === 'add'}
              disabled={!deckName || pending !== undefined}
              aria-label={`Add ${word}${deckName ? ` to ${deckName}` : ''}`}
            >
              Add
            </Button>
            <Button
              variant="ghost"
              onClick={onDismiss}
              loading={pending === 'dismiss'}
              disabled={pending !== undefined}
              aria-label={`Dismiss ${word}`}
            >
              Dismiss
            </Button>
          </>
        )}
      </div>
    </Card>
  );
}

/** A preview only: the picture is not saved with the word. Author and licence are always shown. */
function Picture({ english, enabled }: { english: string; enabled: boolean }) {
  const [broken, setBroken] = useState(false);
  const { data } = useWordPicture(english, enabled);
  if (!enabled || !data || broken) return null;
  return (
    <figure className="space-y-1">
      <img
        src={data.thumbUrl}
        alt={data.altText ?? ''}
        loading="lazy"
        onError={() => setBroken(true)}
        className="h-36 w-full rounded-xl bg-surface-muted object-cover"
      />
      <figcaption className="text-xs text-muted">
        First search result, only a preview. {data.attribution} ({data.licence})
      </figcaption>
    </figure>
  );
}
