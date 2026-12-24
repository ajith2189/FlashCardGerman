import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { WeeklyReport } from '@gvs/shared';
import { count, percent, plural, weekday } from '@/features/stats/format';
import { cn } from '@/lib/cn';
import { suggestionText } from './suggestion';

/** The content of a weekly report, the same on the dashboard and under /stats/week. The caller adds the heading. */
export function WeeklyReportView({ report: r }: { report: WeeklyReport }) {
  const { figures: f, before, limits } = r;
  const suggestion = suggestionText(r);
  const empty = f.reviews === 0;
  return (
    <div className="space-y-5">
      {empty ? (
        <p>
          {r.running
            ? 'No reviews in this week so far.'
            : 'There were no reviews in this week, and that is all right. Your words are still here.'}
        </p>
      ) : (
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Figure
            label="Words learned"
            value={count(f.wordsLearned)}
            before={before && count(before.wordsLearned)}
          />
          <Figure
            label="Reviews"
            value={count(f.reviews)}
            before={before && count(before.reviews)}
          />
          <Figure
            label="Active days"
            value={`${f.activeDays} of 7`}
            before={before && String(before.activeDays)}
          />
          <Figure
            label="Retention"
            value={f.retention.ratio === null ? 'Not enough data' : percent(f.retention.ratio)}
            small={f.retention.ratio === null}
            note={
              f.retention.ratio === null
                ? `${f.retention.reviews} of ${limits.retention} answers needed`
                : undefined
            }
            before={
              f.retention.ratio !== null && before && before.retention.ratio !== null
                ? percent(before.retention.ratio)
                : null
            }
          />
        </dl>
      )}

      <ul className="space-y-2">
        {!empty && (
          <Line label="Weakest category">
            <Weakest report={r} />
          </Line>
        )}
        {r.articles && r.articles.answers > 0 && (
          <Line label="der, die, das">
            {r.articles.ratio === null
              ? `not enough data, ${r.articles.answers} of ${limits.articles} answers in the article trainer`
              : `${percent(r.articles.ratio)} right, ${count(r.articles.correct)} of ${count(r.articles.answers)} answers in the article trainer`}
          </Line>
        )}
        <Line label="Next 7 days">
          {r.ahead.due === 0
            ? 'nothing scheduled yet'
            : `about ${plural(r.ahead.due, 'review')}${
                r.ahead.busiest && r.ahead.busiest.due < r.ahead.due
                  ? `, most of them ${r.ahead.busiest.date === r.ahead.from ? 'today' : `on ${weekday(r.ahead.busiest.date)}`} (${count(r.ahead.busiest.due)})`
                  : ''
              }`}
          {r.ahead.due > 0 && <span className="text-muted"> (estimate)</span>}
        </Line>
      </ul>

      <section
        aria-label="Suggestion"
        className="flex flex-col gap-4 rounded-xl bg-accent-soft p-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="space-y-1">
          <p className="font-semibold">{suggestion.title}</p>
          <p className="text-sm">{suggestion.reason}</p>
        </div>
        <Link
          to={suggestion.to}
          className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl border border-border bg-surface px-4 text-sm font-medium hover:bg-surface-muted"
        >
          {suggestion.action}
        </Link>
      </section>

      <details className="text-sm text-muted">
        <summary className="flex min-h-11 cursor-pointer items-center font-medium underline">
          How this is counted
        </summary>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            A word counts as learned when one of its cards leaves the short learning steps for the
            first time. Forgetting it later does not take it away, and each word counts once.
          </li>
          <li>
            Retention is the share of answers other than Again on cards you had already learned, the
            same figure as in the statistics. It needs {limits.retention} such answers.
          </li>
          <li>
            The week before is shown when both weeks are over and have at least {limits.comparison}{' '}
            answers.
          </li>
          <li>
            Categories are compared by retention from {limits.category} answers each.
            {r.categories.withoutCategory > 0 &&
              ` ${plural(r.categories.withoutCategory, 'answer')} belong to words without a category and are left out.`}
          </li>
          <li>
            The next 7 days start today and count cards that are already scheduled
            {r.ahead.overdue > 0 && `, ${count(r.ahead.overdue)} of them left over from before`}.
            New cards and cards that come back will add to this.
          </li>
          <li>Undone answers never count. A week runs from Monday to Sunday.</li>
        </ul>
      </details>
    </div>
  );
}

function Weakest({ report: { categories: c, limits } }: { report: WeeklyReport }) {
  if (c.weakest?.ratio != null)
    return (
      <>
        {c.weakest.name}, {percent(c.weakest.ratio)} remembered ({count(c.weakest.passed)} of{' '}
        {count(c.weakest.reviews)})
      </>
    );
  return c.compared >= 2
    ? 'none, the lowest ones are level'
    : `not enough data, two categories with ${limits.category} answers are needed`;
}

function Figure({
  label,
  value,
  note,
  before,
  small,
}: {
  label: string;
  value: string;
  note?: string;
  before: string | null;
  small?: boolean;
}) {
  return (
    <div className="flex flex-col rounded-xl bg-surface-muted p-3">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className={cn('font-semibold tabular-nums', small ? 'text-base' : 'text-2xl')}>
        {value}
      </dd>
      {note && <dd className="text-sm text-muted">{note}</dd>}
      {before !== null && <dd className="text-sm text-muted">week before: {before}</dd>}
    </div>
  );
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <li className="sm:flex sm:gap-3">
      <span className="block shrink-0 text-muted sm:w-40">{label}</span>
      <span>{children}</span>
    </li>
  );
}
