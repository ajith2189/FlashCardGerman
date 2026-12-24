import { Link, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Alert, Card } from '@/components/ui/card';
import { dayRange } from '@/features/stats/format';
import { useSettings } from '@/lib/auth';
import { useWeeklyReport } from './api';
import { WeeklyReportView } from './weekly-report';

const step =
  'inline-flex min-h-11 items-center rounded-xl border border-border bg-surface px-4 text-sm font-medium hover:bg-surface-muted';

/** /stats/week: every week can be read again, whether or not its report was hidden on the dashboard. */
export function WeeklyReportPage() {
  const settings = useSettings();
  const week = useSearchParams()[0].get('week') ?? undefined;
  const on = settings.data?.weeklyReport === true;
  const report = useWeeklyReport(week, on);

  if (settings.isPending) return <p className="text-muted">Loading…</p>;
  if (settings.data && !on)
    return (
      <Alert>
        The weekly report is switched off.{' '}
        <Link to="/settings/boosters" className="inline-flex min-h-11 items-center underline">
          Change it in the settings
        </Link>
      </Alert>
    );
  const error = settings.error ?? report.error;
  if (error)
    return (
      <Alert tone="danger" className="flex flex-wrap items-center justify-between gap-3">
        <span>
          The report could not be loaded.{' '}
          {error instanceof TypeError ? 'There is no connection.' : error.message}
        </span>
        <span className="flex gap-2">
          {week && (
            <Link to="/stats/week" className={step}>
              Last week
            </Link>
          )}
          <Button
            variant="secondary"
            onClick={() => void (settings.error ? settings.refetch() : report.refetch())}
          >
            Try again
          </Button>
        </span>
      </Alert>
    );
  if (!report.data)
    return (
      <p role="status" className="text-muted">
        Loading the report…
      </p>
    );
  const r = report.data;
  return (
    <Card className="space-y-5" aria-busy={report.isPlaceholderData}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div aria-live="polite">
          <h2 className="text-xl font-semibold">{dayRange(r.start, r.end)}</h2>
          {r.running && <p className="text-sm text-muted">This week is still running.</p>}
        </div>
        <nav aria-label="Weeks" className="flex gap-2">
          {r.previousWeek && (
            <Link to={`/stats/week?week=${r.previousWeek}`} className={step}>
              Week before
            </Link>
          )}
          {r.nextWeek && (
            <Link to={`/stats/week?week=${r.nextWeek}`} className={step}>
              Week after
            </Link>
          )}
        </nav>
      </div>
      <WeeklyReportView report={r} />
    </Card>
  );
}
