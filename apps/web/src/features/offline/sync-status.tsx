import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import type { SyncStatus } from '@/lib/offline/engine';
import { useOfflineEngine, useSyncStatus, useUpdateReady } from '@/lib/offline/hooks';
import { applyUpdate } from '@/lib/offline';

const answers = (n: number) => `${n} answer${n === 1 ? '' : 's'}`;

const REASONS: Record<string, string> = {
  card_deleted: 'the card was deleted on another device',
  card_not_found: 'the card no longer exists',
  review_not_found: 'the answer to undo was not found',
  clock_ahead: 'the clock of this device is wrong',
  id_conflict: 'it was already recorded differently',
  invalid: 'it could not be read by the server',
};
export const reasonText = (reason: string) => REASONS[reason] ?? 'the server refused it';

/** One sentence about the connection and what is waiting, or null when there is nothing to say. */
export function statusText(s: SyncStatus): string | null {
  const waiting = s.pending > 0 ? `${answers(s.pending)} waiting to sync` : null;
  if (!s.online)
    return waiting
      ? `Offline. ${waiting}; they are saved on this device.`
      : 'Offline. You can study downloaded decks.';
  switch (s.error) {
    case 'signed_out':
      return `Your session has ended. ${waiting ? `${waiting}; sign in again to send them.` : 'Sign in again to sync.'}`;
    case 'different_user':
      return 'Another user is signed in in this browser. Reload the page to continue.';
    case 'server':
      return `Sync problem: the server reported an error. It is tried again automatically.${waiting ? ` ${waiting}.` : ''}`;
    case 'storage':
      return 'This device has no storage left for more pictures and audio.';
  }
  // Online, answers wait for a moment only. A message here would push the study card down after every answer.
  return null;
}

/** Answers the server refused for good, with the reason, until the user has seen them. */
export function SyncIssues({ status, onDismiss }: { status: SyncStatus; onDismiss: () => void }) {
  const { issues } = status;
  if (issues.length === 0) return null;
  return (
    <Alert tone="warning" className="space-y-2">
      <p className="font-medium">{answers(issues.length)} could not be saved:</p>
      <ul className="list-disc pl-5">
        {issues.slice(0, 5).map((i) => (
          <li key={i.id}>
            {i.label ? <span lang="de">{i.label}</span> : 'A card'}: {reasonText(i.reason)}
          </li>
        ))}
        {issues.length > 5 && <li>and {issues.length - 5} more</li>}
      </ul>
      <Button variant="secondary" onClick={onDismiss}>
        Dismiss
      </Button>
    </Alert>
  );
}

/** Connection, waiting answers, refused answers and app updates. Shows nothing when all is well. */
export function OfflineStatus({ className }: { className?: string }) {
  const engine = useOfflineEngine();
  const status = useSyncStatus(engine);
  const updateReady = useUpdateReady();
  const text = status ? statusText(status) : null;
  return (
    <div className={className} aria-live="polite" data-testid="offline-status">
      {text && (
        <Alert tone={status?.error === 'server' ? 'warning' : 'info'} className="mb-4">
          {text}
        </Alert>
      )}
      {engine && status && (
        <div className={status.issues.length > 0 ? 'mb-4' : undefined}>
          <SyncIssues status={status} onDismiss={() => void engine.dismissIssues()} />
        </div>
      )}
      {updateReady && (
        <Alert className="mb-4 flex flex-wrap items-center justify-between gap-3">
          A new version of the app is ready.
          <Button variant="secondary" onClick={applyUpdate}>
            Reload now
          </Button>
        </Alert>
      )}
    </div>
  );
}
