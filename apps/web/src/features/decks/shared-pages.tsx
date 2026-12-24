import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Alert, Card, PageHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { ApiError, api } from '@/lib/api';
import { sharedDecksKey, useDeckMutations, useNotes, useSharedDeck } from '@/lib/decks';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ShareLinkPreview } from '@gvs/shared';
import { NotesList } from './notes-table';

/** Read-only view of a deck someone shared. No editing, no progress; it can be copied to the user's own decks. */
export function SharedDeckPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const deck = useSharedDeck(id);
  const [q, setQ] = useState('');
  const notes = useNotes({ deckId: id, q: q || undefined, sort: 'alpha' }, { shared: true });
  const { copyShared, leaveShared } = useDeckMutations();
  const [leaving, setLeaving] = useState(false);

  if (deck.isError)
    return (
      <Alert tone="danger">
        This deck is no longer shared with you.{' '}
        <Link to="/decks" className="underline">
          Back to decks
        </Link>
      </Alert>
    );
  if (!deck.data || !id) return null;
  const d = deck.data;

  return (
    <div className="space-y-6">
      <Link to="/decks" className="inline-flex min-h-11 items-center text-sm text-muted underline">
        ← All decks
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader title={d.name} description={`Shared by ${d.ownerName} · read-only`} />
        <div className="flex gap-3">
          <Button
            loading={copyShared.isPending}
            onClick={async () => {
              const copy = await copyShared.mutateAsync({ id });
              navigate(`/decks/${copy.id}`);
            }}
          >
            Copy to my decks
          </Button>
          <Button variant="ghost" onClick={() => setLeaving(true)}>
            Remove
          </Button>
        </div>
      </div>
      {copyShared.isError && <Alert tone="danger">Could not copy the deck.</Alert>}
      {leaveShared.isError && <Alert tone="danger">Could not remove the deck.</Alert>}
      <TextField label="Search" type="search" value={q} onChange={(e) => setQ(e.target.value)} />
      {notes.data && <NotesList notes={notes.data.items} />}
      {notes.data?.items.length === 0 && <Card>No notes.</Card>}
      <ConfirmDialog
        open={leaving}
        title="Remove this shared deck?"
        message="It disappears from your list. The owner keeps their deck."
        confirmLabel="Remove"
        onClose={() => setLeaving(false)}
        onConfirm={async () => {
          try {
            await leaveShared.mutateAsync(id);
            navigate('/decks');
          } catch {
            setLeaving(false);
          }
        }}
      />
    </div>
  );
}

/** Landing page for a share link: preview, then accept. */
export function AcceptShareLinkPage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const preview = useQuery({
    queryKey: ['share-link', token],
    queryFn: () => api<ShareLinkPreview>('GET', `/api/share-links/${encodeURIComponent(token)}`),
    retry: false,
  });
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function accept() {
    setBusy(true);
    try {
      const deck = await api<{ id: string }>(
        'POST',
        `/api/share-links/${encodeURIComponent(token)}/accept`,
        {},
      );
      await qc.invalidateQueries({ queryKey: sharedDecksKey });
      navigate(`/shared/${deck.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not accept the link.');
      setBusy(false);
    }
  }

  if (preview.isError)
    return <Alert tone="danger">This link is invalid, expired or was revoked.</Alert>;
  if (!preview.data) return null;
  const p = preview.data;
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <PageHeader
        title={p.deckName}
        description={`${p.ownerName} shared a deck with you (${p.noteCount} notes, read-only).`}
      />
      {error && <Alert tone="danger">{error}</Alert>}
      {p.alreadyAccepted ? (
        <Alert>
          You already have this deck.{' '}
          <Link to="/decks" className="underline">
            Go to decks
          </Link>
        </Alert>
      ) : (
        <Button size="lg" onClick={accept} loading={busy}>
          Add to my shared decks
        </Button>
      )}
    </div>
  );
}
