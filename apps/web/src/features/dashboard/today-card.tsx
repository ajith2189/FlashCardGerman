import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { BoosterSetting, UserSettings } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert, Card } from '@/components/ui/card';
import type { StatsDetails } from '@/features/stats/api';
import { addDays, count, dayShort, plural, weekday } from '@/features/stats/format';
import { cn } from '@/lib/cn';
import type { SyncStatus } from '@/lib/offline/engine';
import { useOfflineEngine } from '@/lib/offline/hooks';
import { loadStudyQueue, type LoadedQueue } from '@/lib/study/load-queue';

const link =
  'inline-flex min-h-14 items-center justify-center rounded-xl px-6 font-medium whitespace-nowrap';
const primary = cn(link, 'bg-accent text-accent-contrast hover:bg-accent-hover');
const secondary = cn(link, 'border border-border bg-surface hover:bg-surface-muted');

/** The page behind "Practice" is empty when all of these are switched off. */
const PRACTICE = [
  'articleTrainer',
  'listeningDrill',
  'confusablePairs',
  'leechRescue',
  'textReader',
] as const satisfies readonly BoosterSetting[];

/** What the study button would open right now: the same queue, so the numbers cannot differ from the study page. */
function useToday(settings: UserSettings, status: SyncStatus | null) {
  const engine = useOfflineEngine();
  return useQuery({
    queryKey: ['study', 'dashboard', status?.online, status?.pending],
    queryFn: () => loadStudyQueue(engine, undefined, settings, 1),
    networkMode: 'always',
    refetchOnReconnect: true,
    retry: false,
    placeholderData: (previous) => previous,
    gcTime: 0,
  });
}

/** `stats` is undefined while it loads and null when it could not be loaded; the numbers of today do not need it. */
export function TodayCard({
  settings,
  status,
  stats,
}: {
  settings: UserSettings;
  status: SyncStatus | null;
  stats: StatsDetails | null | undefined;
}) {
  const queue = useToday(settings, status);
  if (queue.isPending)
    return (
      <Frame>
        <p role="status" className="text-lg text-muted">
          Checking what is due today…
        </p>
      </Frame>
    );
  if (!queue.data)
    return (
      <Frame
        action={
          <Button
            size="lg"
            variant="secondary"
            onClick={() => queue.refetch()}
            loading={queue.isFetching}
          >
            Try again
          </Button>
        }
      >
        <Alert tone="danger">
          {queue.error instanceof TypeError ? 'There is no connection.' : queue.error?.message}
        </Alert>
      </Frame>
    );

  const { counts, source } = queue.data;
  const due = counts.learning + counts.review;
  const deviceNote = source === 'device' && 'Counted from the decks on this device.';
  if (due + counts.new > 0)
    return (
      <Frame
        note={deviceNote}
        action={
          <Link to="/study/all" className={primary}>
            {stats && stats.summary.reviewsToday > 0 ? 'Continue studying' : 'Start studying'}
          </Link>
        }
      >
        <dl className="flex gap-8">
          <Number value={due} label="due" />
          <Number value={counts.new} label="new" />
        </dl>
      </Frame>
    );
  // Whether there are cards at all is only known from the statistics. Offline, the device knows its decks.
  if (stats === undefined && source === 'server')
    return (
      <Frame>
        <p role="status" className="text-lg text-muted">
          Checking what is due today…
        </p>
      </Frame>
    );
  if (stats?.summary.totalCards === 0)
    return (
      <Frame
        action={
          <Link to="/add" className={primary}>
            Add vocabulary
          </Link>
        }
      >
        <p className="text-lg">No cards yet. Add your first words to start studying.</p>
      </Frame>
    );
  const answered = stats?.summary.reviewsToday ?? 0;
  return (
    <Frame
      note={deviceNote || (stats && <Later stats={stats} queue={queue.data} />)}
      action={
        <span className="flex flex-wrap gap-3">
          <Link to="/add" className={primary}>
            Add vocabulary
          </Link>
          {PRACTICE.some((tool) => settings[tool]) && (
            <Link to="/practice" className={secondary}>
              Practice
            </Link>
          )}
        </span>
      }
    >
      <p className="text-lg">
        {answered > 0
          ? `Done for today. You gave ${plural(answered, 'answer')}.`
          : 'Nothing to study right now.'}
      </p>
    </Frame>
  );
}

function Frame({
  children,
  action,
  note,
}: {
  children: ReactNode;
  action?: ReactNode;
  note?: ReactNode;
}) {
  return (
    <Card
      role="region"
      aria-labelledby="today"
      className="flex min-h-32 flex-col gap-5 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="space-y-2">
        <h2 id="today" className="text-sm text-muted">
          Today
        </h2>
        {children}
        {note && <p className="text-sm text-muted">{note}</p>}
      </div>
      {action}
    </Card>
  );
}

function Number({ value, label }: { value: number; label: string }) {
  return (
    <div className="flex flex-row-reverse items-baseline gap-2">
      <dt className="text-muted">{label}</dt>
      <dd className="text-4xl font-semibold tabular-nums">{count(value)}</dd>
    </div>
  );
}

/** Why there is nothing now although cards exist, and when it goes on. */
function Later({ stats, queue }: { stats: StatsDetails; queue: LoadedQueue }) {
  if (stats.dueToday > 0)
    return queue.remaining.review === 0
      ? `Your daily limit of reviews is reached. ${plural(stats.dueToday, 'card')} can wait until tomorrow.`
      : `${plural(stats.dueToday, 'card')} will come back later today.`;
  const next = stats.summary.forecast.find((d) => d.date > stats.today && d.due > 0);
  if (next) {
    const when =
      next.date === addDays(stats.today, 1)
        ? 'tomorrow'
        : next.date < addDays(stats.today, 7)
          ? `on ${weekday(next.date)}`
          : `on ${dayShort(next.date)}`;
    return `Next: ${plural(next.due, 'review')} ${when}.`;
  }
  return stats.cards.new > 0 ? 'More new cards are waiting for another day.' : null;
}
