import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Alert, Card, PageHeader } from '@/components/ui/card';
import { useSettings } from '@/lib/auth';
import { useDecks } from '@/lib/decks';
import { fetchStudyQueue, studyQueueKey } from '@/lib/study/queue-api';
import { ReviewSender } from '@/lib/study/review-sender';
import { StudySession } from './study-session';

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
      {scope === '' ? <DeckChooser /> : <StudyRun key={scope} deckId={deckId} />}
    </div>
  );
}

function DeckChooser() {
  const decks = useDecks();
  const navigate = useNavigate();
  const all = useQuery({
    queryKey: studyQueueKey(undefined, -1),
    queryFn: () => fetchStudyQueue(undefined, 1),
    gcTime: 0,
  });
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <Card className="space-y-3">
        <h2 className="text-lg font-semibold">All decks</h2>
        <p className="text-muted">
          {all.data
            ? `${all.data.counts.review + all.data.counts.learning} due, ${all.data.counts.new} new today`
            : 'Checking what is due…'}
        </p>
        <Button size="lg" onClick={() => navigate('/study/all')}>
          Study all decks
        </Button>
      </Card>
      {decks.error && <Alert tone="danger">{decks.error.message}</Alert>}
      {decks.data && decks.data.length > 0 && (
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
      {decks.data?.length === 0 && (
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

function StudyRun({ deckId }: { deckId: string | undefined }) {
  const settings = useSettings();
  // One sender per page: unsent answers survive "check for more cards".
  const sender = useMemo(() => new ReviewSender(), []);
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
      await sender.flush(); // send what is pending first, so answered cards are not offered again
      const q = await fetchStudyQueue(deckId);
      const pending = sender.pendingCardIds();
      return { ...q, cards: q.cards.filter((c) => !pending.has(c.cardId)) };
    },
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  if (queue.isPending || settings.isPending) return <p className="text-muted">Loading cards…</p>;
  if (queue.error || settings.error || !queue.data || !settings.data) {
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
  return (
    <StudySession
      key={run}
      cards={queue.data.cards}
      settings={settings.data}
      sender={sender}
      onMore={() => setRun((n) => n + 1)}
    />
  );
}
