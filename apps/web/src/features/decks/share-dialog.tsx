import { useState } from 'react';
import type { FormEvent } from 'react';
import { Alert } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { TextField } from '@/components/ui/field';
import { ApiError } from '@/lib/api';
import { useShareManagement } from '@/lib/decks';

export function ShareDialog({
  deckId,
  open,
  onClose,
}: {
  deckId: string;
  open: boolean;
  onClose: () => void;
}) {
  const { shares, links, share, unshare, createLink, revokeLink } = useShareManagement(deckId);
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string>();
  const [newLink, setNewLink] = useState<string>();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    try {
      await share.mutateAsync(email);
      setEmail('');
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 404
          ? 'No account with that email.'
          : err instanceof ApiError
            ? err.message
            : 'Could not share.',
      );
    }
  }

  async function makeLink() {
    const created = await createLink.mutateAsync(7).catch(() => null);
    if (!created) return; // the message is shown below
    setNewLink(`${window.location.origin}/share/${created.token}`);
  }

  const active =
    links.data?.filter((l) => !l.revokedAt && new Date(l.expiresAt) > new Date()) ?? [];

  return (
    <Dialog open={open} onClose={onClose} title="Share deck">
      <p className="text-sm text-muted">
        Shared decks are read-only. People can view and copy your notes, but never see your
        progress.
      </p>
      <form onSubmit={submit} className="space-y-2" noValidate>
        <TextField
          label="Share with (email)"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={error}
        />
        <Button type="submit" loading={share.isPending} disabled={!email}>
          Share
        </Button>
      </form>
      {shares.data && shares.data.length > 0 && (
        <ul className="divide-y divide-border">
          {shares.data.map((s) => (
            <li key={s.id} className="flex min-h-11 items-center justify-between gap-3 py-1">
              <span>
                {s.name} <span className="text-sm text-muted">{s.email}</span>
              </span>
              <Button
                variant="ghost"
                onClick={() => unshare.mutate(s.id)}
                aria-label={`Stop sharing with ${s.name}`}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <hr className="border-border" />
      <div className="space-y-2">
        <p className="font-medium">Link (7 days)</p>
        <Button variant="secondary" onClick={makeLink} loading={createLink.isPending}>
          Create link
        </Button>
        {newLink && (
          <Alert tone="success">
            <p>Copy it now; it is shown only once. Recipients must be signed in.</p>
            <input
              readOnly
              value={newLink}
              onFocus={(e) => e.target.select()}
              className="mt-2 min-h-11 w-full rounded-lg border border-control bg-surface px-2 py-2 text-sm"
              aria-label="Share link"
            />
          </Alert>
        )}
        {active.length > 0 && (
          <ul className="divide-y divide-border">
            {active.map((l) => (
              <li
                key={l.id}
                className="flex min-h-11 items-center justify-between gap-3 py-1 text-sm"
              >
                <span>Expires {new Date(l.expiresAt).toLocaleDateString()}</span>
                <Button
                  variant="ghost"
                  onClick={() => revokeLink.mutate(l.id)}
                  aria-label={`Revoke the link that expires ${new Date(l.expiresAt).toLocaleDateString()}`}
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {(unshare.isError || createLink.isError || revokeLink.isError) && (
        <Alert tone="danger">That did not work. Please try again.</Alert>
      )}
      <div className="flex justify-end">
        <Button variant="ghost" onClick={onClose}>
          Done
        </Button>
      </div>
    </Dialog>
  );
}
