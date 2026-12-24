import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { CATEGORIES, CEFR_LEVELS, WORD_TYPES } from '@gvs/shared';
import type { Note } from '@gvs/shared';
import { Alert, Card, PageHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { SelectField, TextField } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { announce } from '@/lib/announce';
import { useDeck, useDeckMutations, useDecks, useNoteMutations, useNotes } from '@/lib/decks';
import type { NoteFilters } from '@/lib/decks';
import { NoteFormDialog } from './note-form';
import { NotesList } from './notes-table';
import { ShareDialog } from './share-dialog';

function EditDeckDialog({
  deckId,
  open,
  onClose,
}: {
  deckId: string;
  open: boolean;
  onClose: () => void;
}) {
  const deck = useDeck(deckId);
  const { update, reverseCards } = useDeckMutations();
  const [name, setName] = useState<string>();
  const [description, setDescription] = useState<string>();
  const [reverse, setReverse] = useState<boolean>();
  if (!deck.data) return null;
  const d = deck.data;
  const reverseOn = reverse ?? d.reverseEnabled;

  async function save() {
    try {
      await update.mutateAsync({
        id: d.id,
        name: name ?? d.name,
        description: description ?? d.description ?? '',
        reverseEnabled: reverseOn,
      });
      if (reverseOn && !d.reverseEnabled) await reverseCards.mutateAsync(d.id);
      onClose();
    } catch {
      // The message is shown above the buttons.
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title="Deck settings">
      <TextField label="Name" value={name ?? d.name} onChange={(e) => setName(e.target.value)} />
      <TextField
        label="Description"
        value={description ?? d.description ?? ''}
        onChange={(e) => setDescription(e.target.value)}
      />
      <label className="flex min-h-11 items-center gap-3">
        <input
          type="checkbox"
          className="size-5"
          checked={reverseOn}
          onChange={(e) => setReverse(e.target.checked)}
        />
        <span>
          German → English cards
          <span className="block text-sm text-muted">
            Turning this on adds the cards to existing notes.
          </span>
        </span>
      </label>
      {(update.isError || reverseCards.isError) && (
        <Alert tone="danger">Could not save the settings. Please try again.</Alert>
      )}
      <div className="flex justify-end gap-3">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={save} loading={update.isPending}>
          Save
        </Button>
      </div>
    </Dialog>
  );
}

function BulkBar({ ids, deckId, onDone }: { ids: string[]; deckId: string; onDone: () => void }) {
  const decks = useDecks();
  const { bulk } = useNoteMutations();
  const [tags, setTags] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const run = async (action: Record<string, unknown>) => {
    try {
      await bulk.mutateAsync({ noteIds: ids, ...action } as never);
    } catch {
      return; // the message is shown in the bar, and the selection stays
    }
    announce(`Done: ${ids.length} ${ids.length === 1 ? 'note' : 'notes'}.`);
    onDone();
  };
  const tagList = tags
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  return (
    <Card
      className="space-y-3 sm:sticky sm:bottom-24 sm:z-10 lg:bottom-4"
      role="region"
      aria-label="Bulk actions"
    >
      <p className="font-medium">{ids.length} selected</p>
      {bulk.isError && <Alert tone="danger">That did not work. Please try again.</Alert>}
      <div className="flex flex-wrap items-end gap-3">
        <SelectField
          label="Move to"
          value=""
          onChange={(e) => e.target.value && run({ action: 'move', deckId: e.target.value })}
        >
          <option value="">Choose a deck…</option>
          {decks.data
            ?.filter((d) => d.id !== deckId)
            .map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
        </SelectField>
        <TextField
          label="Tags"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          placeholder="a, b"
        />
        <Button
          variant="secondary"
          disabled={tagList.length === 0}
          onClick={() => run({ action: 'add_tags', tags: tagList })}
        >
          Add tags
        </Button>
        <Button
          variant="secondary"
          disabled={tagList.length === 0}
          onClick={() => run({ action: 'remove_tags', tags: tagList })}
        >
          Remove tags
        </Button>
        <Button variant="secondary" onClick={() => run({ action: 'suspend', suspended: true })}>
          Suspend
        </Button>
        <Button variant="secondary" onClick={() => run({ action: 'suspend', suspended: false })}>
          Unsuspend
        </Button>
        <Button variant="danger" onClick={() => setConfirmDelete(true)}>
          Delete
        </Button>
      </div>
      <ConfirmDialog
        open={confirmDelete}
        title={`Delete ${ids.length} note${ids.length === 1 ? '' : 's'}?`}
        message="The notes and all their cards, including review progress, will be removed."
        confirmLabel="Delete"
        loading={bulk.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={async () => {
          await run({ action: 'delete' });
          setConfirmDelete(false);
        }}
      />
    </Card>
  );
}

export function DeckPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const deck = useDeck(id);
  const { remove } = useDeckMutations();
  const [filters, setFilters] = useState<NoteFilters>({ sort: 'recent', page: 1 });
  const notes = useNotes({ ...filters, deckId: id });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Filters that are folded away on a phone must not hide words silently.
  const activeFilters = [
    filters.tag,
    filters.wordType,
    filters.cefr,
    filters.category,
    filters.state,
    filters.difficulty,
  ].filter(Boolean).length;
  const [moreFilters, setMoreFilters] = useState(false);
  const [editing, setEditing] = useState<Note | undefined>();
  const [adding, setAdding] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [settings, setSettings] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const setFilter = (k: keyof NoteFilters) => (e: { target: { value: string } }) => {
    setFilters((f) => ({ ...f, [k]: e.target.value || undefined, page: 1 }));
    setSelected(new Set());
  };

  if (deck.isError)
    return (
      <Alert tone="danger">
        This deck does not exist.{' '}
        <Link to="/decks" className="underline">
          Back to decks
        </Link>
      </Alert>
    );
  if (!deck.data || !id) return null;
  const d = deck.data;
  const total = notes.data?.total ?? 0;
  const pageSize = notes.data?.pageSize ?? 50;
  const pages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-6">
      <Link to="/decks" className="inline-flex min-h-11 items-center text-sm text-muted underline">
        ← All decks
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader
          title={d.name}
          description={d.description ?? `${d.counts.notes} notes · ${d.counts.due} due`}
        />
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => setAdding(true)}>Add note</Button>
          <Button variant="secondary" onClick={() => setSharing(true)}>
            Share
          </Button>
          <Button variant="secondary" onClick={() => setSettings(true)}>
            Settings
          </Button>
          <Button variant="ghost" onClick={() => setDeleting(true)}>
            Delete
          </Button>
        </div>
      </div>

      <Card className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <TextField
          label="Search"
          type="search"
          value={filters.q ?? ''}
          onChange={setFilter('q')}
          placeholder="German or English"
          className="lg:col-span-2"
        />
        <Button
          variant="secondary"
          className="sm:hidden"
          aria-expanded={moreFilters}
          aria-controls="more-filters"
          onClick={() => setMoreFilters((v) => !v)}
        >
          {moreFilters ? 'Fewer filters' : 'More filters'}
          {activeFilters > 0 && ` (${activeFilters} active)`}
        </Button>
        <div id="more-filters" className={cn('gap-3 sm:contents', moreFilters ? 'grid' : 'hidden')}>
          <TextField label="Tag" value={filters.tag ?? ''} onChange={setFilter('tag')} />
          <SelectField label="Type" value={filters.wordType ?? ''} onChange={setFilter('wordType')}>
            <option value="">All</option>
            {WORD_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </SelectField>
          <SelectField label="Level" value={filters.cefr ?? ''} onChange={setFilter('cefr')}>
            <option value="">All</option>
            {CEFR_LEVELS.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </SelectField>
          <SelectField
            label="Category"
            value={filters.category ?? ''}
            onChange={setFilter('category')}
          >
            <option value="">All</option>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </SelectField>
          <SelectField label="Status" value={filters.state ?? ''} onChange={setFilter('state')}>
            <option value="">All</option>
            <option value="new">New</option>
            <option value="learning">Learning</option>
            <option value="review">Review</option>
            <option value="due">Due now</option>
            <option value="suspended">Suspended</option>
            <option value="leech">Leeches</option>
          </SelectField>
          <SelectField
            label="Difficulty"
            value={filters.difficulty ?? ''}
            onChange={setFilter('difficulty')}
          >
            <option value="">All</option>
            <option value="unrated">Not studied</option>
            <option value="easy">Easy</option>
            <option value="medium">Medium</option>
            <option value="hard">Hard</option>
          </SelectField>
          <SelectField label="Sort" value={filters.sort ?? 'recent'} onChange={setFilter('sort')}>
            <option value="recent">Recently changed</option>
            <option value="alpha">A–Z</option>
          </SelectField>
        </div>
      </Card>

      {notes.isError && <Alert tone="danger">Could not load the notes.</Alert>}
      {notes.data && notes.data.items.length === 0 && (
        <Card>
          <p className="font-medium">
            {d.counts.notes === 0 ? 'This deck is empty.' : 'No notes match these filters.'}
          </p>
        </Card>
      )}
      {notes.data && notes.data.items.length > 0 && (
        <>
          <div className="flex items-center justify-between">
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input
                id="select-all-notes"
                type="checkbox"
                className="size-5"
                checked={selected.size === notes.data.items.length}
                onChange={(e) =>
                  setSelected(
                    e.target.checked ? new Set(notes.data.items.map((n) => n.id)) : new Set(),
                  )
                }
              />
              Select all on this page
            </label>
            <p className="text-sm text-muted" aria-live="polite">
              {total} note{total === 1 ? '' : 's'}
            </p>
          </div>
          <NotesList
            notes={notes.data.items}
            selectable
            selected={selected}
            onToggle={(nid) =>
              setSelected((s) => {
                const next = new Set(s);
                if (!next.delete(nid)) next.add(nid);
                return next;
              })
            }
            onOpen={setEditing}
          />
          {pages > 1 && (
            <div className="flex items-center justify-center gap-3">
              <Button
                variant="secondary"
                disabled={(filters.page ?? 1) <= 1}
                onClick={() => setFilters((f) => ({ ...f, page: (f.page ?? 1) - 1 }))}
              >
                Previous
              </Button>
              <span className="text-sm">
                Page {filters.page ?? 1} of {pages}
              </span>
              <Button
                variant="secondary"
                disabled={(filters.page ?? 1) >= pages}
                onClick={() => setFilters((f) => ({ ...f, page: (f.page ?? 1) + 1 }))}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
      {selected.size > 0 && (
        <BulkBar
          ids={[...selected]}
          deckId={id}
          onDone={() => {
            setSelected(new Set());
            // The bar disappears together with the button that was pressed.
            document.getElementById('select-all-notes')?.focus();
          }}
        />
      )}

      {remove.isError && <Alert tone="danger">Could not delete the deck.</Alert>}
      <NoteFormDialog open={adding} onClose={() => setAdding(false)} deckId={id} />
      <NoteFormDialog
        open={Boolean(editing)}
        onClose={() => setEditing(undefined)}
        note={editing}
      />
      <ShareDialog deckId={id} open={sharing} onClose={() => setSharing(false)} />
      <EditDeckDialog deckId={id} open={settings} onClose={() => setSettings(false)} />
      <ConfirmDialog
        open={deleting}
        title={`Delete “${d.name}”?`}
        message={`This removes the deck, its ${d.counts.notes} notes and all review progress. People it is shared with lose access.`}
        confirmLabel="Delete deck"
        loading={remove.isPending}
        onClose={() => setDeleting(false)}
        onConfirm={async () => {
          try {
            await remove.mutateAsync(id);
            navigate('/decks');
          } catch {
            setDeleting(false);
          }
        }}
      />
    </div>
  );
}
