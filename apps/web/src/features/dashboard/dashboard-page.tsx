import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { WeeklyReportCard } from '@/features/boosters/insights/weekly-report-card';
import { useStats } from '@/features/stats/api';
import { useMe, useSettings } from '@/lib/auth';
import { usePageTitle } from '@/lib/page-title';
import { useOfflineEngine, useSyncStatus } from '@/lib/offline/hooks';
import { TodayCard } from './today-card';
import { WeekCard } from './week-card';
import { RecentWords, WordIdeas } from './word-cards';

function greeting(date = new Date()) {
  const h = date.getHours();
  return h < 11 ? 'Guten Morgen' : h < 18 ? 'Guten Tag' : 'Guten Abend';
}

/** What to do today comes first; everything below it is optional reading. */
export function DashboardPage() {
  usePageTitle('Home');
  const me = useMe();
  const settings = useSettings();
  const stats = useStats();
  const status = useSyncStatus(useOfflineEngine());
  const firstName = me.data?.name.split(' ')[0] ?? '';

  // Answers given just before coming here may still be on their way: count again once they have arrived.
  const pending = status?.pending ?? 0;
  const waited = useRef(0);
  const { refetch } = stats;
  useEffect(() => {
    if (pending < waited.current) void refetch();
    waited.current = pending;
  }, [pending, refetch]);

  const colored = settings.data?.articleColors ?? true;
  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <p className="text-muted" lang="de">
          {greeting()}, {firstName}
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">Ready for today’s German?</h1>
      </header>

      {settings.data && (
        <TodayCard
          settings={settings.data}
          status={status}
          stats={stats.data ?? (stats.isError ? null : undefined)}
        />
      )}
      {!settings.data && settings.isError && (
        <Problem text="Your settings could not be loaded." query={settings} />
      )}

      {stats.data ? (
        <WeekCard stats={stats.data} />
      ) : stats.isError ? (
        <Problem text="Streak and progress could not be loaded." query={stats} />
      ) : (
        <p role="status" className="text-muted">
          Loading your progress…
        </p>
      )}

      {me.data && stats.data && settings.data?.weeklyReport && (
        <WeeklyReportCard
          userId={me.data.id}
          today={stats.data.today}
          firstReviewDay={stats.data.firstReviewDay}
        />
      )}

      <div className="grid gap-6 empty:hidden md:grid-cols-2">
        <RecentWords colored={colored} />
        <WordIdeas colored={colored} />
      </div>
    </div>
  );
}

/** Without a connection this is expected, so it is said calmly; anything else is an error. */
function Problem({
  text,
  query,
}: {
  text: string;
  query: { error: Error | null; refetch: () => unknown; isFetching: boolean };
}) {
  const offline = query.error instanceof TypeError;
  return (
    <Alert
      tone={offline ? 'info' : 'danger'}
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <span>
        {offline
          ? `${text} They appear again with a connection.`
          : `${text} ${query.error?.message}`}
      </span>
      <Button variant="secondary" onClick={() => query.refetch()} loading={query.isFetching}>
        Try again
      </Button>
    </Alert>
  );
}
