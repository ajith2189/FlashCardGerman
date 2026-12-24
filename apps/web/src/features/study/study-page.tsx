import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Alert, Card, PageHeader } from '@/components/ui/card';
import { OfflineStatus } from '@/features/offline/sync-status';
import { useSettings } from '@/lib/auth';
import { useDecks } from '@/lib/decks';
import type { SyncStatus } from '@/lib/offline/engine';
import { useOfflineEngine, useSyncStatus } from '@/lib/offline/hooks';
import { UnavailableMediaContext } from '@/lib/offline/media-context';
import { createOfflineTransport } from '@/lib/offline/transport';
import { loadStudyQueue } from '@/lib/study/load-queue';
import { studyQueueKey } from '@/lib/study/queue-api';
import { ReviewSender } from '@/lib/study/review-sender';
import { StudySession } from './study-session';

const NOTHING = {};

/**
 * Study screen, mounted at `/study/*`. `/study` offers the deck chooser; `/study/all` studies every deck;
 * `/study/<deckId>` studies one deck.
 */
export function StudyPage() {
  const scope = useParams()['*'] ?? '';
  const deckId = scope === 'all' ? undefined : scope;
  return (
    <div>
      <PageHeader title="Study" />
      <OfflineStatus className="mx-auto max-w-2xl" />
      {scope === '' ? <DeckChooser /> : <StudyRun key={scope} deckId={deckId} />}
    </div>
  );
}

function DeckChooser() {
  const engine = useOfflineEngine();
  const status = useSyncStatus(engine);
  const settings = useSettings();
  const decks = useDecks();
  const navigate = useNavigate();
  const all = useQuery({
    queryKey: [...studyQueueKey(undefined, -1), status?.online],
    queryFn: () => loadStudyQueue(engine, undefined, settings.data!, 1),
    enabled: Boolean(settings.data),
    networkMode: 'always',
    retry: false,
    gcTime: 0,
  });
  const offline = status !== null && (!status.online || all.data?.source === 'device');
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Card className="space-y-3">
        <h2 className="text-lg font-semibold">All decks</h2>
        <p className="text-muted">
          {all.data
            ? `${all.data.counts.review + all.data.counts.learning} due, ${all.data.counts.new} new today`
            : (all.error?.message ?? 'Checking what is due…')}
        </p>
        <Button size="lg" disabled={all.isError} onClick={() => navigate('/study/all')}>
          {offline ? 'Study all downloaded decks' : 'Study all decks'}
        </Button>
      </Card>
      {offline && <DownloadedDecks status={status} />}
      {!offline && decks.error && <Alert tone="danger">{decks.error.message}</Alert>}
      {!offline && decks.data && decks.data.length > 0 && (
        <Card className="space-y-2">
          <h2 className="text-lg font-semibold">One deck</h2>
          <ul className="space-y-2">
            {decks.data.map((d) => (
              <li key={d.id}>
                <Link
                  to={`/study/${d.id}`}
                  className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border px-4 py-2 hover:bg-surface-muted"
                >
                  <span className="font-medium">{d.name}</span>
                  <span className="text-sm text-muted">
                    {d.counts.due} due, {d.counts.new} new
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {!offline && decks.data?.length === 0 && (
        <Alert>
          You have no decks yet.{' '}
          <Link className="underline" to="/decks">
            Create one
          </Link>{' '}
          to start studying.
        </Alert>
      )}
    </div>
  );
}

/** Offline, only the decks on this device can be studied. */
function DownloadedDecks({ status }: { status: SyncStatus }) {
  const engine = useOfflineEngine();
  const settings = useSettings();
  const decks = useQuery({
    queryKey: ['offline', 'chooser', status.pending, status.downloads, status.meta],
    queryFn: () => engine!.overview(settings.data!),
    enabled: Boolean(engine && settings.data),
    networkMode: 'always',
    placeholderData: (previous) => previous,
    gcTime: 0,
  });
  if (!decks.data || decks.data.length === 0) return null;
  return (
    <Card className="space-y-2">
      <h2 className="text-lg font-semibold">Downloaded decks</h2>
      <ul className="space-y-2">
        {decks.data.map((d) => (
          <li key={d.id}>
            <Link
              to={`/study/${d.id}`}
              className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border px-4 py-2 hover:bg-surface-muted"
            >
              <span className="font-medium">{d.name}</span>
              <span className="text-sm text-muted">
                {d.due} due, {d.fresh} new
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function StudyRun({ deckId }: { deckId: string | undefined }) {
  const settings = useSettings();
  const engine = useOfflineEngine();
  const status = useSyncStatus(engine);
  // One sender per page. It hands every answer to the device's queue, which survives a reload.
  const sender = useMemo(() => new ReviewSender(createOfflineTransport(engine)), [engine]);
  useEffect(() => {
    const retry = () => void sender.flush();
    window.addEventListener('online', retry);
    return () => {
      window.removeEventListener('online', retry);
      sender.dispose();
    };
  }, [sender]);

  const [run, setRun] = useState(0);
  const queue = useQuery({
    queryKey: studyQueueKey(deckId, run),
    queryFn: async () => {
      await sender.flush(); // hand over what is pending first, so answered cards are not offered again
      const q = await loadStudyQueue(engine, deckId, settings.data!);
      const pending = sender.pendingCardIds();
      return { ...q, cards: q.cards.filter((c) => !pending.has(c.cardId)) };
    },
    enabled: Boolean(settings.data),
    networkMode: 'always', // offline, the queue comes from the device
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  });

  if (settings.isPending || (queue.isPending && settings.data))
    return <p className="text-muted">Loading cards…</p>;
  if (!queue.data || !settings.data) {
    return (
      <Card className="space-y-3">
        <Alert tone="danger">
          {queue.error?.message ?? settings.error?.message ?? 'The cards could not be loaded.'}
        </Alert>
        <div className="flex gap-3">
          <Button onClick={() => void (queue.error ? queue.refetch() : settings.refetch())}>
            Try again
          </Button>
          <Link to="/study" className="inline-flex min-h-11 items-center px-3 underline">
            Choose another deck
          </Link>
        </div>
      </Card>
    );
  }
  const offline = status !== null && !status.online;
  return (
    <UnavailableMediaContext value={offline ? queue.data.unavailable : NOTHING}>
      <StudySession
        key={run}
        cards={queue.data.cards}
        settings={settings.data}
        sender={sender}
        onMore={() => setRun((n) => n + 1)}
      />
    </UnavailableMediaContext>
  );
}
