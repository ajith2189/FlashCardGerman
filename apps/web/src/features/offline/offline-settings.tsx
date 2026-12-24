import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { UserSettings } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert, Card } from '@/components/ui/card';
import { useSettings } from '@/lib/auth';
import { useDecks } from '@/lib/decks';
import type { DeckOverview, OfflineEngine, SyncStatus } from '@/lib/offline/engine';
import { useOfflineEngine, useSyncStatus } from '@/lib/offline/hooks';
import { OfflineStatus } from './sync-status';
import { StudyReminder } from './study-reminder';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Mounted at /settings/offline: what is on this device, what is waiting, and what cannot be offline. */
export function OfflineSettings() {
  const engine = useOfflineEngine();
  const status = useSyncStatus(engine);
  const settings = useSettings();
  if (!engine || !status || !settings.data) {
    return (
      <Card>
        <p className="text-muted">
          {engine || settings.isPending
            ? 'Loading…'
            : 'This browser cannot store decks, so offline studying is not available here.'}
        </p>
      </Card>
    );
  }
  return (
    <div className="space-y-6">
      <div>
        <OfflineStatus />
        <StudyReminder />
      </div>
      <SyncCard engine={engine} status={status} />
      <DecksCard engine={engine} status={status} settings={settings.data} />
      <LimitsCard />
    </div>
  );
}

function SyncCard({ engine, status }: { engine: OfflineEngine; status: SyncStatus }) {
  const last = status.meta.lastSyncAt;
  const rows: Array<[string, string]> = [
    ['Connection', status.online ? 'Online' : 'Offline'],
    ['Answers waiting to sync', String(status.pending)],
    ['Last sync', last ? new Date(last).toLocaleString() : 'Not yet'],
  ];
  return (
    <Card className="space-y-4">
      <h2 className="text-lg font-semibold">Sync</h2>
      <dl className="grid gap-3 sm:grid-cols-3">
        {rows.map(([label, value]) => (
          <div key={label} className="rounded-xl bg-surface-muted p-3">
            <dt className="text-sm text-muted">{label}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <Button variant="secondary" loading={status.syncing} onClick={() => void engine.sync()}>
        Sync now
      </Button>
      {status.mediaLeft > 0 && (
        <p role="status" className="text-sm text-muted">
          Downloading pictures and audio: {status.mediaLeft} left
        </p>
      )}
    </Card>
  );
}

/** Whether pages can be opened without a connection (needs HTTPS and a service worker). */
function useAppShellReady() {
  const [ready, setReady] = useState<boolean | null>(() =>
    'serviceWorker' in navigator ? null : false,
  );
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let active = true;
    const update = () =>
      void navigator.serviceWorker
        .getRegistration()
        .then((r) => active && setReady(Boolean(r?.active)));
    update();
    navigator.serviceWorker.addEventListener('controllerchange', update);
    return () => {
      active = false;
      navigator.serviceWorker.removeEventListener('controllerchange', update);
    };
  }, []);
  return ready;
}

function DecksCard({
  engine,
  status,
  settings,
}: {
  engine: OfflineEngine;
  status: SyncStatus;
  settings: UserSettings;
}) {
  const decks = useDecks();
  const shell = useAppShellReady();
  const overview = useQuery({
    queryKey: ['offline', 'overview', engine.userId, status.downloads, status.files, status.meta],
    queryFn: () => engine.overview(settings),
    networkMode: 'always',
    placeholderData: (previous) => previous,
    gcTime: 0,
  });
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (id: string, work: () => Promise<void>) => {
    setBusy(id);
    try {
      await work();
    } finally {
      setBusy(null);
    }
  };
  const stored = new Map((overview.data ?? []).map((d) => [d.id, d]));
  const names = new Map<string, string>([
    ...(overview.data ?? []).map((d) => [d.id, d.name] as const),
    ...(decks.data ?? []).map((d) => [d.id, d.name] as const),
  ]);
  const rows = [...names].map(([id, name]) => ({
    id,
    name,
    chosen: status.downloads.includes(id),
    info: stored.get(id),
  }));

  return (
    <Card className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">Decks on this device</h2>
        <p className="text-sm text-muted">
          Downloaded decks can be studied without a connection. Changes made elsewhere arrive with
          the next sync.
        </p>
      </div>
      {shell === false && (
        <Alert tone="warning">
          The app itself cannot open without a connection in this browser. That needs a secure
          (HTTPS) address; on an iPad, add the app to the Home Screen.
        </Alert>
      )}
      {rows.length === 0 && (
        <p className="text-muted">
          {decks.isPending && status.online ? 'Loading decks…' : 'There are no decks to show.'}
        </p>
      )}
      <ul className="divide-y divide-border">
        {rows.map((deck) => (
          <li key={deck.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0 space-y-1">
              <p className="font-medium">{deck.name}</p>
              {deck.chosen && <DeckInfo info={deck.info} />}
            </div>
            {deck.chosen ? (
              <Button
                variant="secondary"
                loading={busy === deck.id}
                onClick={() => void run(deck.id, () => engine.removeDownload(deck.id))}
                aria-label={`Remove ${deck.name} from this device`}
              >
                Remove
              </Button>
            ) : (
              <Button
                loading={busy === deck.id}
                disabled={!status.online || busy !== null}
                onClick={() =>
                  void run(deck.id, async () => {
                    // Asks the browser not to evict the data; it decides on its own (Home Screen apps: yes).
                    await navigator.storage?.persist?.().catch(() => false);
                    await engine.download(deck.id);
                  })
                }
                aria-label={`Download ${deck.name}`}
              >
                Download
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function DeckInfo({ info }: { info: DeckOverview | undefined }) {
  if (!info?.ready)
    return <p className="text-sm text-muted">Not complete yet. Waiting for a sync.</p>;
  return (
    <div className="space-y-1 text-sm text-muted">
      <p>
        Available offline: {info.cards} card{info.cards === 1 ? '' : 's'}
        {info.stored > 0 &&
          `, ${info.stored} picture${info.stored === 1 ? '' : 's'} and recordings (${formatBytes(info.bytes)})`}
      </p>
      {info.blocked > 0 && (
        <p>
          {info.blocked} picture{info.blocked === 1 ? '' : 's'} or recordings not available offline
          because of their licence
        </p>
      )}
      {info.missing > 0 && <p>{info.missing} not downloaded yet</p>}
    </div>
  );
}

function LimitsCard() {
  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-semibold">What works offline</h2>
      <ul className="list-disc space-y-2 pl-5 text-sm">
        <li>
          You can study and undo. Your answers are kept on this device and sent in order when the
          connection is back.
        </li>
        <li>
          Adding or editing words, statistics, settings and decks shared with you need a connection.
        </li>
        <li>
          Pictures and recordings are stored only if their licence allows it. Unsplash pictures are
          never stored.
        </li>
        <li>
          The next dates shown offline are a forecast. The server calculates the final ones from all
          your answers on all devices.
        </li>
        <li>Signing out removes the downloaded decks from this device.</li>
        <li>Study reminders appear inside the app while it is open, not as notifications.</li>
      </ul>
    </Card>
  );
}
