import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreatedInvite, Invite, Role } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert, Card } from '@/components/ui/card';
import { SelectField, TextField } from '@/components/ui/field';
import { api } from '@/lib/api';

const key = ['admin', 'invites'] as const;

export function InvitesPage() {
  const qc = useQueryClient();
  const [role, setRole] = useState<Role>('member');
  const [days, setDays] = useState(7);
  const [note, setNote] = useState('');
  const [created, setCreated] = useState<CreatedInvite | null>(null);
  const [copied, setCopied] = useState(false);

  const invites = useQuery({
    queryKey: key,
    queryFn: () => api<Invite[]>('GET', '/api/admin/invites'),
  });
  const create = useMutation({
    mutationFn: () =>
      api<CreatedInvite>('POST', '/api/admin/invites', {
        role,
        expiresInDays: days,
        note: note || undefined,
      }),
    onSuccess: (inv) => {
      setCreated(inv);
      setCopied(false);
      setNote('');
      void qc.invalidateQueries({ queryKey: key });
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api('DELETE', `/api/admin/invites/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });

  const link = created ? `${window.location.origin}/invite/${created.code}` : '';

  return (
    <div className="space-y-6">
      <Card className="space-y-4">
        <h2 className="text-lg font-semibold">New invite</h2>
        <p className="text-sm text-muted">
          Each invite works once and expires. The link is shown only now — copy it before leaving.
        </p>
        <div className="grid gap-4 sm:grid-cols-3">
          <SelectField label="Role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </SelectField>
          <TextField
            label="Valid for (days)"
            type="number"
            min={1}
            max={30}
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          />
          <TextField
            label="Note (optional)"
            placeholder="e.g. for Lena"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        {create.error && <Alert tone="danger">{create.error.message}</Alert>}
        <Button onClick={() => create.mutate()} loading={create.isPending}>
          Create invite
        </Button>
        {created && (
          <Alert tone="success" className="space-y-2">
            <p className="font-medium">Invite link</p>
            <p className="font-mono text-sm break-all">{link}</p>
            <Button
              variant="secondary"
              onClick={async () => {
                await navigator.clipboard.writeText(link);
                setCopied(true);
              }}
            >
              {copied ? 'Copied' : 'Copy link'}
            </Button>
          </Alert>
        )}
      </Card>

      <Card>
        <h2 className="mb-4 text-lg font-semibold">Invites</h2>
        {invites.isPending && <p className="text-muted">Loading…</p>}
        {invites.data?.length === 0 && <p className="text-muted">No invites yet.</p>}
        <ul className="divide-y divide-border">
          {invites.data?.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-medium">
                  {i.note ?? 'Invite'}{' '}
                  <span className="text-sm font-normal text-muted">· {i.role}</span>
                </p>
                <p className="text-sm text-muted">
                  {i.status === 'used' && `Used by ${i.usedByEmail ?? 'a deleted user'}`}
                  {i.status === 'active' && `Expires ${new Date(i.expiresAt).toLocaleDateString()}`}
                  {i.status === 'expired' && 'Expired'}
                  {i.status === 'revoked' && 'Revoked'}
                </p>
              </div>
              {i.status === 'active' && (
                <Button
                  variant="ghost"
                  onClick={() => revoke.mutate(i.id)}
                  aria-label={`Revoke ${i.note ? `the invite “${i.note}”` : `the invite that expires ${new Date(i.expiresAt).toLocaleDateString()}`}`}
                >
                  Revoke
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
