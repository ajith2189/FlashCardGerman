import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router';
import { STARTER_DECKS } from '@gvs/shared';
import { Alert, Card, PageHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { ApiError } from '@/lib/api';
import { useDeckMutations, useDecks, useSharedDecks } from '@/lib/decks';

function CreateDeckDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { create } = useDeckMutations();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [reverse, setReverse] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    try {
      await create.mutateAsync({
        name,
        description: description || undefined,
        reverseEnabled: reverse,
      });
      setName('');
      setDescription('');
      setReverse(false);
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? (err.fieldErrors().name ?? err.message)
          : 'Could not create the deck.',
      );
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title="New deck">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <TextField
          label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          error={error}
          autoFocus
          required
        />
        <TextField
          label="Description (optional)"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            className="size-5"
            checked={reverse}
            onChange={(e) => setReverse(e.target.checked)}
          />
          <span>
            Also create German → English cards
            <span className="block text-sm text-muted">
              Off by default: it doubles your daily reviews.
            </span>
          </span>
        </label>
        <div className="flex justify-end gap-3">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={create.isPending}>
            Create deck
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function StarterDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { starters } = useDeckMutations();
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string>();

  async function submit() {
    setError(undefined);
    try {
      await starters.mutateAsync(picked);
      setPicked([]);
      onClose();
    } catch {
      setError('Could not create the decks.');
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title="Starter decks">
      <p className="text-muted">
        These decks start empty. Add words yourself or with the Add screen; nothing is invented for
        you.
      </p>
      <ul className="space-y-1">
        {STARTER_DECKS.map((d) => (
          <li key={d.key}>
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                className="size-5"
                checked={picked.includes(d.key)}
                onChange={(e) =>
                  setPicked((p) =>
                    e.target.checked ? [...p, d.key] : p.filter((k) => k !== d.key),
                  )
                }
              />
              <span>
                {d.name}
                <span className="block text-sm text-muted">{d.description}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="flex justify-end gap-3">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={submit} disabled={picked.length === 0} loading={starters.isPending}>
          Create {picked.length || ''} deck{picked.length === 1 ? '' : 's'}
        </Button>
      </div>
    </Dialog>
  );
}

export function DecksPage() {
  const decks = useDecks();
  const shared = useSharedDecks();
  const [creating, setCreating] = useState(false);
  const [starting, setStarting] = useState(false);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader title="Decks" description="Your vocabulary, organised." />
        <div className="flex gap-3">
          <Button variant="secondary" onClick={() => setStarting(true)}>
            Starter decks
          </Button>
          <Button onClick={() => setCreating(true)}>New deck</Button>
        </div>
      </div>

      {decks.isError && <Alert tone="danger">Could not load your decks.</Alert>}
      {decks.data?.length === 0 && (
        <Card>
          <p className="font-medium">No decks yet.</p>
          <p className="text-muted">Create one, or start from a template.</p>
        </Card>
      )}
      <ul className="grid gap-4 sm:grid-cols-2">
        {decks.data?.map((d) => (
          <li key={d.id}>
            <Link to={`/decks/${d.id}`} className="block rounded-card focus-visible:outline-2">
              <Card className="h-full transition-shadow hover:shadow-md">
                <h2 className="text-lg font-semibold">{d.name}</h2>
                {d.description && <p className="text-sm text-muted">{d.description}</p>}
                <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-1 text-sm">
                  <div>
                    <dt className="text-muted">Notes</dt>
                    <dd className="font-medium">{d.counts.notes}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">New</dt>
                    <dd className="font-medium">{d.counts.new}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Learning</dt>
                    <dd className="font-medium">{d.counts.learning}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Due</dt>
                    <dd className="font-medium">{d.counts.due}</dd>
                  </div>
                </dl>
                {d.shareCount > 0 && (
                  <p className="mt-3 text-sm text-muted">Shared with {d.shareCount}</p>
                )}
              </Card>
            </Link>
          </li>
        ))}
      </ul>

      {shared.data && shared.data.length > 0 && (
        <section aria-labelledby="shared-heading" className="space-y-3">
          <h2 id="shared-heading" className="text-xl font-semibold">
            Shared with you
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2">
            {shared.data.map((d) => (
              <li key={d.id}>
                <Link to={`/shared/${d.id}`} className="block rounded-card">
                  <Card className="h-full transition-shadow hover:shadow-md">
                    <h3 className="text-lg font-semibold">{d.name}</h3>
                    <p className="text-sm text-muted">
                      By {d.ownerName} · {d.noteCount} notes · read-only
                    </p>
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <CreateDeckDialog open={creating} onClose={() => setCreating(false)} />
      <StarterDialog open={starting} onClose={() => setStarting(false)} />
    </div>
  );
}
