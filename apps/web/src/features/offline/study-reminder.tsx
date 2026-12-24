import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { studyDayStart } from '@gvs/study';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { useSettings } from '@/lib/auth';
import { useOfflineEngine } from '@/lib/offline/hooks';
import { loadStudyQueue } from '@/lib/study/load-queue';

const KEY = 'gvs-reminder-dismissed';

/**
 * In-app study reminder (setting "Study reminders"): shown while the app is open and cards are due, once per study
 * day. There is no push notification; docs/worklogs/offline.md explains why.
 */
export function StudyReminder({ now = () => new Date() }: { now?: () => Date }) {
  const engine = useOfflineEngine();
  const { data: settings } = useSettings();
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(KEY));
  const enabled = settings?.reminders === true;
  const due = useQuery({
    queryKey: ['study', 'reminder'],
    queryFn: () => loadStudyQueue(engine, undefined, settings!, 1),
    enabled,
    networkMode: 'always',
    retry: false,
    refetchInterval: 15 * 60_000,
  });
  if (!enabled || !due.data) return null;
  const today = studyDayStart(now(), settings.timeZone, settings.dayStartHour).toISOString();
  const count = due.data.counts.learning + due.data.counts.review;
  if (count === 0 || dismissed === today) return null;
  return (
    <Alert className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <span>
        {count} card{count === 1 ? ' is' : 's are'} due today.
      </span>
      <span className="flex gap-2">
        <Link
          to="/study/all"
          className="inline-flex min-h-11 items-center rounded-xl bg-accent px-4 text-sm font-medium text-accent-contrast"
        >
          Study now
        </Link>
        <Button
          variant="ghost"
          onClick={() => {
            localStorage.setItem(KEY, today);
            setDismissed(today);
          }}
        >
          Not today
        </Button>
      </span>
    </Alert>
  );
}
