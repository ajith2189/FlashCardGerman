import { Fragment, useState } from 'react';
import { Link } from 'react-router';
import type { FamilyWord, Note } from '@gvs/shared';
import { GermanNoun } from '@/components/ui/article';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { useSettings } from '@/lib/auth';
import { CardForm } from './card-form';
import { useEntries, useWordFamily } from './reader-api';
import type { FamilyTarget } from './reader-api';

export function GermanWord({ word }: { word: Pick<FamilyWord, 'lemma' | 'article'> }) {
  const settings = useSettings();
  return word.article ? (
    <GermanNoun
      article={word.article}
      word={word.lemma}
      colored={settings.data?.articleColors ?? true}
    />
  ) : (
    <span lang="de" className="font-semibold">
      {word.lemma}
    </span>
  );
}

function FamilyRow({
  word,
  note,
  deckId,
  onDeckChange,
  onSaved,
}: {
  word: FamilyWord;
  note?: string;
  deckId: string;
  onDeckChange: (id: string) => void;
  onSaved?: (note: Note) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [saved, setSaved] = useState<string>();
  const entries = useEntries(adding ? [word.entryId] : undefined);
  const noteId = saved ?? word.noteId;
  const entry = entries.data?.entries[0];
  return (
    <li className="space-y-3 border-t border-border py-3 first:border-t-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="min-w-0 flex-1 basis-48">
          <p>
            <GermanWord word={word} />
            {word.wordType === 'noun' && !word.article && (
              <span className="text-sm text-muted"> (no article in the dictionary)</span>
            )}
            {word.gloss && <span className="text-muted">: {word.gloss}</span>}
          </p>
          {note && <p className="text-sm text-muted">{note}</p>}
        </div>
        {noteId ? (
          <Link
            to={`/notes/${noteId}`}
            className="inline-flex min-h-11 items-center text-sm underline"
          >
            In your decks<span className="sr-only">: {word.lemma}</span>
          </Link>
        ) : (
          !adding && (
            <Button
              variant="secondary"
              aria-label={`Create card for ${word.lemma}`}
              onClick={() => setAdding(true)}
            >
              Create card
            </Button>
          )
        )}
      </div>
      {adding && !noteId && entries.isPending && <p className="text-sm text-muted">Loading…</p>}
      {adding && !noteId && entries.isError && (
        <Alert tone="danger">The dictionary entry could not be loaded.</Alert>
      )}
      {adding && !noteId && entry && (
        <CardForm
          draft={entry.draft}
          deckId={deckId}
          onDeckChange={onDeckChange}
          onCancel={() => setAdding(false)}
          onSaved={(n) => {
            setSaved(n.id);
            setAdding(false);
            onSaved?.(n);
          }}
        />
      )}
    </li>
  );
}

/** Related words and the parts of a compound. Everything here is in the dictionary; the link between them may not be. */
export function WordFamilyList({
  target,
  deckId: initialDeck,
  onSaved,
}: {
  target: FamilyTarget;
  deckId: string;
  onSaved?: (note: Note) => void;
}) {
  const family = useWordFamily(target);
  const [chosenDeck, setDeck] = useState<string>();
  const deckId = chosenDeck ?? initialDeck;
  if (family.isPending) return <p className="text-sm text-muted">Loading…</p>;
  if (family.isError) return <Alert tone="danger">The word family could not be loaded.</Alert>;
  const f = family.data;
  if (!f.dictionaryAvailable)
    return (
      <p className="text-sm text-muted">
        No dictionary is imported yet, so related words cannot be shown.
      </p>
    );
  if (!f.inDictionary)
    return <p className="text-sm text-muted">This word is not in the dictionary.</p>;
  if (f.splits.length === 0 && f.related.length === 0)
    return <p className="text-sm text-muted">No related words found in the dictionary.</p>;

  const [split, ...others] = f.splits;
  const row = { deckId, onDeckChange: setDeck, onSaved };
  return (
    <div className="space-y-5">
      {split && (
        <section className="space-y-2">
          <h3 className="font-medium">Parts of the word</h3>
          <p className="text-sm text-muted">
            A suggestion. The last part gives the compound its article.
          </p>
          <p className="text-lg" data-testid="split">
            {split.map((p, i) => (
              <Fragment key={p.entryId}>
                {i > 0 && ' + '}
                <GermanWord word={p} />
                {p.linking && p.linking !== '-' && (
                  <span className="text-muted" lang="de">
                    {' '}
                    + -{p.linking}-
                  </span>
                )}
              </Fragment>
            ))}
          </p>
          <ul>
            {split.map((p) => (
              <FamilyRow key={p.entryId} word={p} {...row} />
            ))}
          </ul>
          {others.length > 0 && (
            <p className="text-sm text-muted">
              Also possible:{' '}
              <span lang="de">
                {others.map((s) => s.map((p) => p.lemma).join(' + ')).join('; ')}
              </span>
            </p>
          )}
        </section>
      )}
      {f.related.length > 0 && (
        <section className="space-y-2">
          <h3 className="font-medium">Related words</h3>
          <ul>
            {f.related.map((r) => (
              <FamilyRow
                key={r.entryId}
                word={r}
                note={r.evidence === 'pattern' ? `Possibly related: ${r.reason}` : r.reason}
                {...row}
              />
            ))}
          </ul>
        </section>
      )}
      <p className="text-xs text-muted">
        Words, articles and meanings: Wiktionary, CC BY-SA 4.0.{' '}
        <Link to="/sources" className="underline">
          Sources
        </Link>
      </p>
    </div>
  );
}
