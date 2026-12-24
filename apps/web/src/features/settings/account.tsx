import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { changePasswordSchema } from '@gvs/shared';
import type { ChangePasswordInput, SessionInfo } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert, Card } from '@/components/ui/card';
import { TextField } from '@/components/ui/field';
import { api } from '@/lib/api';
import { meKey, useLogout, useMe } from '@/lib/auth';
import { forgetLocalUser } from '@/lib/offline';

const cleanUpFailed = (err: unknown) => console.error('Local clean-up failed', err);

function describeDevice(ua: string | null) {
  if (!ua) return 'Unknown device';
  if (/iPad/.test(ua)) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return 'Android';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Linux/.test(ua)) return 'Linux';
  return 'Browser';
}

export function AccountSettings() {
  const me = useMe();
  const logout = useLogout();
  const navigate = useNavigate();
  return (
    <div className="space-y-6">
      <Card className="space-y-1">
        <h2 className="text-lg font-semibold">Profile</h2>
        <p>{me.data?.name}</p>
        <p className="text-muted">{me.data?.email}</p>
        <p className="text-sm text-muted">Role: {me.data?.role}</p>
        <div className="pt-3">
          <Button
            variant="secondary"
            onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/login') })}
          >
            Sign out
          </Button>
        </div>
      </Card>
      <ChangePassword />
      <Sessions />
      <DeleteAccount />
    </div>
  );
}

function ChangePassword() {
  const form = useForm({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '', revokeOtherSessions: true },
  });
  const qc = useQueryClient();
  const change = useMutation({
    mutationFn: (v: ChangePasswordInput) => api('POST', '/api/me/password', v),
    onSuccess: () => {
      form.reset();
      void qc.invalidateQueries({ queryKey: ['me', 'sessions'] });
    },
  });
  const { errors } = form.formState;
  return (
    <Card>
      <h2 className="mb-4 text-lg font-semibold">Change password</h2>
      <form
        onSubmit={form.handleSubmit((v) => change.mutate(v as ChangePasswordInput))}
        className="space-y-4"
        noValidate
      >
        <TextField
          label="Current password"
          type="password"
          autoComplete="current-password"
          error={errors.currentPassword?.message}
          {...form.register('currentPassword')}
        />
        <TextField
          label="New password"
          type="password"
          autoComplete="new-password"
          error={errors.newPassword?.message}
          {...form.register('newPassword')}
        />
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            className="size-5 accent-[var(--accent)]"
            {...form.register('revokeOtherSessions')}
          />
          Sign out my other devices
        </label>
        {change.error && <Alert tone="danger">{change.error.message}</Alert>}
        {change.isSuccess && <Alert tone="success">Password changed.</Alert>}
        <Button type="submit" loading={change.isPending}>
          Change password
        </Button>
      </form>
    </Card>
  );
}

function Sessions() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const sessions = useQuery({
    queryKey: ['me', 'sessions'],
    queryFn: () => api<SessionInfo[]>('GET', '/api/me/sessions'),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api('DELETE', `/api/me/sessions/${encodeURIComponent(id)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['me', 'sessions'] }),
  });
  const revokeAll = useMutation({
    mutationFn: () => api('POST', '/api/me/sessions/revoke-all', { keepCurrent: false }),
    onSuccess: () => {
      void forgetLocalUser().catch(cleanUpFailed);
      qc.clear();
      qc.setQueryData(meKey, null);
      navigate('/login');
    },
  });
  return (
    <Card>
      <h2 className="mb-4 text-lg font-semibold">Signed-in devices</h2>
      {sessions.isPending && <p className="text-muted">Loading…</p>}
      <ul className="divide-y divide-border">
        {sessions.data?.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-4 py-3">
            <div>
              <p className="font-medium">
                {describeDevice(s.userAgent)}{' '}
                {s.current && (
                  <span className="ml-1 rounded-md bg-accent-soft px-2 py-0.5 text-xs">
                    This device
                  </span>
                )}
              </p>
              <p className="text-sm text-muted">
                Since {new Date(s.createdAt).toLocaleDateString()}
              </p>
            </div>
            {!s.current && (
              <Button
                variant="ghost"
                onClick={() => revoke.mutate(s.id)}
                aria-label={`Sign out ${describeDevice(s.userAgent)}`}
              >
                Sign out
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Button
        variant="secondary"
        className="mt-4"
        loading={revokeAll.isPending}
        onClick={() => revokeAll.mutate()}
      >
        Sign out everywhere
      </Button>
    </Card>
  );
}

function DeleteAccount() {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const qc = useQueryClient();
  const navigate = useNavigate();
  const del = useMutation({
    mutationFn: () => api('DELETE', '/api/me', { password }),
    onSuccess: () => {
      void forgetLocalUser({ accountDeleted: true }).catch(cleanUpFailed);
      qc.clear();
      qc.setQueryData(meKey, null);
      navigate('/login');
    },
  });
  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-semibold">Delete account</h2>
      <p className="text-muted">
        This permanently deletes your account, decks, cards and review history. It cannot be undone.
      </p>
      {!open ? (
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Delete my account…
        </Button>
      ) : (
        <div className="space-y-3">
          <TextField
            label="Confirm with your password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {del.error && <Alert tone="danger">{del.error.message}</Alert>}
          <div className="flex gap-3">
            <Button
              variant="danger"
              disabled={!password}
              loading={del.isPending}
              onClick={() => del.mutate()}
            >
              Permanently delete
            </Button>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
