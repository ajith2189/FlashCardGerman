import { Card } from '@/components/ui/card';
import type { StatsDetails } from '@/features/stats/api';
import {
  addDays,
  count,
  dayLong,
  plural,
  restDayText,
  weekStart,
  weekday,
} from '@/features/stats/format';
import { cn } from '@/lib/cn';

/** Streak, the days of the running week, and two totals. */
export function WeekCard({ stats }: { stats: StatsDetails }) {
  const { summary, streak, today } = stats;
  const monday = weekStart(today);
  const reviews = new Map(stats.days.slice(-7).map((d) => [d.date, d.reviews]));
  const rest = restDayText(streak);
  return (
    <Card role="region" aria-labelledby="week" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
        <div>
          <h2 id="week" className="text-sm text-muted">
            Streak
          </h2>
          <p className="text-2xl font-semibold">{plural(summary.streakDays, 'day')}</p>
        </div>
        <ol aria-label="This week" className="grid grid-cols-7 gap-1 sm:gap-3">
          {Array.from({ length: 7 }, (_, i) => {
            const date = addDays(monday, i);
            const n = reviews.get(date) ?? 0;
            const rested = streak.usedThisWeek === date;
            const text =
              n > 0
                ? plural(n, 'review')
                : rested
                  ? 'rest day'
                  : date > today
                    ? 'still to come'
                    : date === today
                      ? 'today, no reviews yet'
                      : 'no reviews';
            return (
              <li key={date} title={`${dayLong(date)}: ${text}`} className="text-center">
                <span aria-hidden className="block text-xs text-muted">
                  {weekday(date).slice(0, 2)}
                </span>
                <span
                  aria-hidden
                  className={cn(
                    'mx-auto mt-1 flex size-8 items-center justify-center rounded-full text-sm font-semibold sm:size-9',
                    n > 0
                      ? 'bg-accent text-accent-contrast'
                      : rested
                        ? 'border-2 border-accent'
                        : 'bg-surface-muted text-muted',
                    date === today && 'outline-2 outline-offset-2 outline-border',
                  )}
                >
                  {n > 0 ? '✓' : rested ? '☾' : ''}
                </span>
                <span className="sr-only">
                  {weekday(date)}: {text}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
      {rest && <p className="text-sm">{rest}</p>}
      <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
        {[
          ['Reviewed today', summary.reviewsToday],
          ['Words learned so far', stats.learnedWords],
          ['Longest streak', plural(summary.longestStreakDays, 'day')],
        ].map(([label, value]) => (
          <div key={label} className="flex gap-2">
            <dt className="text-muted">{label}</dt>
            <dd className="font-semibold tabular-nums">
              {typeof value === 'number' ? count(value) : value}
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}
