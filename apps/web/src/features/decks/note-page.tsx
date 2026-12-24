import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { GermanNoun } from '@/components/ui/article';
import { Button } from '@/components/ui/button';
import { Alert, Card } from '@/components/ui/card';
import { GermanSentence, SeparableLegend } from '@/features/boosters/cards/german-sentence';
import { CardNoteTools } from '@/features/boosters/cards/note-tools';
import { ReaderNoteTools } from '@/features/boosters/reader/note-tools';
import { MediaPanel } from '@/features/media/media-panel';
import { useSettings } from '@/lib/auth';
import { useNote } from '@/lib/decks';
import { usePageTitle } from '@/lib/page-title';
import { CardStates, Chip, noteTitle } from './note-card';
import { NoteFormDialog } from './note-form';

/** One word with everything that belongs to it: forms, examples, recordings, picture and learning tools. */
export function NotePage() {
  const { id } = useParams();
  const note = useNote(id);
  const settings = useSettings();
  const [editing, setEditing] = useState(false);
  usePageTitle(note.data && noteTitle(note.data));

  if (note.isPending) return <p className="text-muted">Loading…</p>;
  if (note.isError)
    return (
      <Alert tone="danger">
        {note.error.message}{' '}
        <Link to="/decks" className="underline">
          Back to decks
        </Link>
      </Alert>
    );
  const n = note.data;
  const highlight = settings.data?.separableHighlight ?? false;
  return (
    <div className="space-y-6">
      <Link
        to={`/decks/${n.deckId}`}
        className="inline-flex min-h-11 items-center text-sm text-muted underline"
      >
        ← Back to the deck
      </Link>
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h1 className="text-3xl font-semibold tracking-tight wrap-anywhere hyphens-auto">
              {n.article ? (
                <GermanNoun
                  article={n.article}
                  word={n.german}
                  colored={settings.data?.articleColors ?? true}
                />
              ) : (
                <span lang="de">{n.german}</span>
              )}
            </h1>
            <p className="text-lg text-muted">{n.english}</p>
          </div>
          <Button variant="secondary" onClick={() => setEditing(true)}>
            Edit
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {n.plural && (
            <span>
              Plural: <span lang="de">{n.plural}</span>
            </span>
          )}
          {n.infinitive && (
            <span>
              Infinitive: <span lang="de">{n.infinitive}</span>
            </span>
          )}
          <Chip>{n.wordType}</Chip>
          {n.cefrLevel && (
            <Chip tone="accent">
              {n.cefrLevel}
              {n.cefrEstimated ? ' (estimated)' : ''}
            </Chip>
          )}
          <CardStates note={n} />
        </div>
        {n.usageNotes && <p className="rounded-xl bg-surface-muted p-3 text-sm">{n.usageNotes}</p>}
        {n.examples.length > 0 && (
          <section aria-label="Examples">
            <h2 className="mb-2 text-sm font-medium text-muted">Examples</h2>
            <ul className="space-y-3">
              {n.examples.map((e) => (
                <li key={e.id}>
                  <p lang="de">
                    <GermanSentence text={e.german} word={n} highlight={highlight} />
                  </p>
                  <p className="text-sm text-muted">{e.english}</p>
                  {e.licence && (
                    <p className="text-xs text-muted">
                      {[e.author, e.licence].filter(Boolean).join(', ')}
                    </p>
                  )}
                </li>
              ))}
            </ul>
            <SeparableLegend
              sentences={n.examples.map((e) => e.german)}
              word={n}
              highlight={highlight}
            />
          </section>
        )}
      </Card>
      <CardNoteTools note={n} />
      <ReaderNoteTools note={n} />
      <Card>
        <MediaPanel noteId={n.id} german={n.german} english={n.english} examples={n.examples} />
      </Card>
      <NoteFormDialog open={editing} onClose={() => setEditing(false)} note={n} />
    </div>
  );
}
