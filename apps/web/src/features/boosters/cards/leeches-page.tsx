import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { Leeches } from '@gvs/shared';
import { Alert, Card, PageHeader } from '@/components/ui/card';
import { Chip, noteTitle } from '@/features/decks/note-card';
import { api } from '@/lib/api';
import { useSettings } from '@/lib/auth';
import { LeechActions } from './leech-tools';
import { MemoryHookEditor } from './memory-hook';

/** Words with a flagged card (forgotten too often), each with something to do about it. */
export function LeechesPage() {
  const settings = useSettings();
  return (
    <div>
      <PageHeader
        title="Difficult words"
        description="Words you keep forgetting. Changing the card helps more than repeating it again."
      />
      {settings.isPending && <p className="text-muted">Loading…</p>}
      {settings.error && <Alert tone="danger">{settings.error.message}</Alert>}
      {settings.data &&
        (settings.data.leechRescue ? (
          <LeechList clozeCards={settings.data.clozeCards} />
        ) : (
          <Alert>
            Help with difficult words is switched off.{' '}
            <Link to="/settings/boosters" className="underline">
              Learning tools
            </Link>
          </Alert>
        ))}
    </div>
  );
}

function LeechList({ clozeCards }: { clozeCards: boolean }) {
  // Under the key of the notes, so that every change of a note loads the list again.
  const leeches = useQuery({
    queryKey: ['notes', 'leeches'],
    queryFn: () => api<Leeches>('GET', '/api/boosters/leeches'),
  });
  if (leeches.isPending) return <p className="text-muted">Loading…</p>;
  if (leeches.error) return <Alert tone="danger">{leeches.error.message}</Alert>;
  if (leeches.data.items.length === 0)
    return <Alert tone="success">No difficult words at the moment.</Alert>;
  return (
    <ul className="space-y-4">
      {leeches.data.items.map(({ note, lapses, suspended }) => (
        <li key={note.id}>
          <Card className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h2 lang="de" className="text-xl font-semibold">
                  {noteTitle(note)}
                </h2>
                <p className="text-muted">{note.english}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Chip tone="warning">Forgotten {lapses} times</Chip>
                {suspended && <Chip>Paused</Chip>}
              </div>
            </div>
            <MemoryHookEditor note={note} />
            <LeechActions note={note} />
            <Link to={`/notes/${note.id}`} className="inline-flex min-h-11 items-center underline">
              {clozeCards ? 'Find a better picture or add a gap card' : 'Find a better picture'}
            </Link>
          </Card>
        </li>
      ))}
    </ul>
  );
}
