import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ScheduleCheck, UserSettings } from '@gvs/shared';
import { Button } from '@/components/ui/button';
import { Alert, Card } from '@/components/ui/card';
import { announce } from '@/lib/announce';
import { api } from '@/lib/api';
import { settingsKey } from '@/lib/auth';

const number = new Intl.NumberFormat('en-GB');
const points = (error: number) => (error * 100).toFixed(1);
const days = (list: number[]) => list.map((d) => number.format(d)).join(', ');

/** Fits the review schedule to the user's own answers. Nothing changes without "Use this schedule". */
export function PersonalSchedule({ settings }: { settings: UserSettings }) {
  const qc = useQueryClient();
  const personal = settings.personalSchedule;
  const check = useMutation({
    mutationFn: () => api<ScheduleCheck>('POST', '/api/study/schedule/check'),
    // The other two results are alerts, which screen readers announce themselves.
    onSuccess: (r) => {
      if (r.result === 'better') announce('A schedule from your answers fits you better.');
    },
  });
  const saved = (message: string) => (data: UserSettings) => {
    qc.setQueryData(settingsKey, data);
    void qc.invalidateQueries({ queryKey: ['study'] });
    check.reset();
    announce(message);
  };
  const apply = useMutation({
    mutationFn: (proposalId: string) =>
      api<UserSettings>('POST', '/api/study/schedule/apply', { proposalId }),
    onSuccess: saved('Your personal schedule is now used.'),
  });
  const reset = useMutation({
    mutationFn: () => api<UserSettings>('DELETE', '/api/study/schedule'),
    onSuccess: saved('The standard schedule is used again.'),
  });
  const r = check.data;
  const error = check.error ?? apply.error ?? reset.error;

  return (
    <Card className="space-y-4">
      <h2 className="text-lg font-semibold">Personal schedule (beta)</h2>
      <p className="text-sm text-muted">
        Some people forget faster than others. The app can compare its schedule with your own
        answers and adjust the time between reviews.
      </p>
      <p>
        {personal
          ? `You use a personal schedule, calculated on ${new Date(personal.calculatedAt).toLocaleDateString('en-GB')} from ${number.format(personal.answers)} answers.`
          : 'You use the standard schedule.'}
      </p>
      <div className="space-y-3 empty:hidden">
        {r?.result === 'not_enough' && (
          <Alert tone="info">
            There are not enough answers yet: {number.format(r.answers)} of{' '}
            {number.format(r.needed)}. Only answers that you gave on a later day count.
          </Alert>
        )}
        {r?.result === 'no_better' && (
          <Alert tone="info">
            Your current schedule already fits your {number.format(r.answers)} answers. There is
            nothing to change.
          </Alert>
        )}
        {r?.result === 'better' && (
          <div className="space-y-3 rounded-xl bg-surface-muted p-4">
            <p className="font-medium">
              A schedule from your {number.format(r.answers)} answers fits you better.
            </p>
            <p>
              On your newest answers, the forecast was typically off by {points(r.errorNow)}{' '}
              percentage points. With the new schedule it is {points(r.errorNew)}.
            </p>
            <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
              <dt className="text-muted">Now</dt>
              <dd>{days(r.intervalsNow)} days</dd>
              <dt className="text-muted">New</dt>
              <dd>{days(r.intervalsNew)} days</dd>
            </dl>
            <p className="text-sm text-muted">
              Days between reviews of a new word that you always answer with “Good”. Dates that are
              already planned stay. Each word changes with its next answer.
            </p>
          </div>
        )}
      </div>
      {error && <Alert tone="danger">{error.message}</Alert>}
      <div className="flex flex-wrap gap-3">
        {r?.result === 'better' ? (
          <>
            <Button loading={apply.isPending} onClick={() => apply.mutate(r.proposalId)}>
              Use this schedule
            </Button>
            <Button variant="ghost" onClick={() => check.reset()}>
              Keep the current one
            </Button>
          </>
        ) : (
          <Button variant="secondary" loading={check.isPending} onClick={() => check.mutate()}>
            Check my answers
          </Button>
        )}
        {personal && (
          <Button variant="ghost" loading={reset.isPending} onClick={() => reset.mutate()}>
            Back to the standard schedule
          </Button>
        )}
      </div>
    </Card>
  );
}
