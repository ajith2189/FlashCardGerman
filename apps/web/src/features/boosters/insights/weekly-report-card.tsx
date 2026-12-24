import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { Alert, Card } from '@/components/ui/card';
import { addDays, dayRange, weekStart } from '@/features/stats/format';
import { useHiddenReport, useWeeklyReport } from './api';
import { WeeklyReportView } from './weekly-report';

/**
 * The report of the last complete week on the dashboard, until the user hides it. Not shown before the first full
 * chance to have one: `firstReviewDay` after that week means there is nothing to tell. A report that cannot be loaded
 * is left out; the dashboard works without it, and /stats/week shows the error.
 */
export function WeeklyReportCard({
  userId,
  today,
  firstReviewDay,
}: {
  userId: string;
  today: string;
  firstReviewDay: string | null;
}) {
  const monday = addDays(weekStart(today), -7);
  const { hidden, setHidden } = useHiddenReport(userId, monday);
  const relevant = firstReviewDay !== null && firstReviewDay < addDays(monday, 7);
  const report = useWeeklyReport(undefined, relevant && !hidden);
  const [justHidden, setJustHidden] = useState(false);
  const undo = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (justHidden) undo.current?.querySelector('button')?.focus();
  }, [justHidden]);

  if (hidden && justHidden)
    return (
      <div ref={undo}>
        <Alert className="flex flex-wrap items-center justify-between gap-3">
          <span>
            Hidden for this week. You can still read it in your{' '}
            <Link to="/stats/week" className="inline-flex min-h-11 items-center underline">
              statistics
            </Link>
            .
          </span>
          <Button
            variant="secondary"
            onClick={() => {
              setHidden(false);
              setJustHidden(false);
            }}
          >
            Show it again
          </Button>
        </Alert>
      </div>
    );
  if (!relevant || hidden || !report.data) return null;
  return (
    <Card role="region" aria-labelledby="weekly-report" className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="weekly-report" className="text-lg font-semibold">
            Your last week
          </h2>
          <p className="text-sm text-muted">{dayRange(report.data.start, report.data.end)}</p>
        </div>
        <Button
          variant="ghost"
          onClick={() => {
            setHidden(true);
            setJustHidden(true);
          }}
        >
          Hide for this week
        </Button>
      </div>
      <WeeklyReportView report={report.data} />
    </Card>
  );
}
