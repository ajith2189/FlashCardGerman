import { Link } from 'react-router';
import type { Note } from '@gvs/shared';
import { Chip, CardStates, noteTitle } from './note-card';

/** One row per note. With `selectable`, a checkbox column supports bulk actions. */
export function NotesList({
  notes,
  selectable,
  selected,
  onToggle,
  onOpen,
}: {
  notes: Note[];
  selectable?: boolean;
  selected?: Set<string>;
  onToggle?: (id: string) => void;
  onOpen?: (n: Note) => void;
}) {
  return (
    <ul className="divide-y divide-border rounded-card bg-surface shadow-card">
      {notes.map((n) => (
        <li key={n.id} className="flex items-start gap-3 px-4 py-3">
          {selectable && (
            <label className="-my-1 -ml-2 flex size-11 shrink-0 items-center justify-center">
              <input
                type="checkbox"
                className="size-5"
                checked={selected?.has(n.id) ?? false}
                onChange={() => onToggle?.(n.id)}
                aria-label={`Select ${noteTitle(n)}`}
              />
            </label>
          )}
          <button
            type="button"
            className="min-h-11 min-w-0 flex-1 text-left wrap-anywhere disabled:cursor-default"
            onClick={() => onOpen?.(n)}
            disabled={!onOpen}
          >
            <span className="flex flex-wrap items-baseline gap-x-3">
              <span lang="de" className="text-lg font-semibold">
                {noteTitle(n)}
              </span>
              {n.plural && (
                <span className="text-sm text-muted">
                  Pl. <span lang="de">{n.plural}</span>
                </span>
              )}
              {n.infinitive && n.infinitive !== n.german && (
                <span lang="de" className="text-sm text-muted">
                  {n.infinitive}
                </span>
              )}
            </span>
            <span className="block text-muted">{n.english}</span>
            <span className="mt-1 flex flex-wrap gap-1.5">
              <Chip>{n.wordType}</Chip>
              {n.cefrLevel && (
                <Chip tone="accent">
                  {n.cefrLevel}
                  {n.cefrEstimated ? ' (estimated)' : ''}
                </Chip>
              )}
              {n.tags.map((t) => (
                <Chip key={t}>#{t}</Chip>
              ))}
              <CardStates note={n} />
            </span>
          </button>
          {selectable && (
            <Link
              to={`/notes/${n.id}`}
              className="inline-flex min-h-11 shrink-0 items-center px-2 text-sm underline"
              aria-label={`Details of ${noteTitle(n)}`}
            >
              Details
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}
