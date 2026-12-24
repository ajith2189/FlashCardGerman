import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Alert, Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { GermanNoun } from '@/components/ui/article';
import { useSettings } from '@/lib/auth';
import { cn } from '@/lib/cn';
import { useStats, type Activity, type StatsDetails, type StatsWord } from './api';
import { TimeChart, type Point } from './chart';
import { count, dayLong, dayShort, duration, percent, plural, restDayText } from './format';
import { Heatmap } from './heatmap';

export function Overview() {
  const stats = useStats();
  if (stats.isPending)
    return (
      <p role="status" className="text-muted">
        Loading your statistics…
      </p>
    );
  if (!stats.data)
    return (
      <Alert tone="danger" className="flex flex-wrap items-center justify-between gap-3">
        <span>
          Your statistics could not be loaded.{' '}
          {stats.error instanceof TypeError ? 'There is no connection.' : stats.error?.message}
        </span>
        <Button variant="secondary" onClick={() => stats.refetch()} loading={stats.isFetching}>
          Try again
        </Button>
      </Alert>
    );
  return <Figures data={stats.data} />;
}

const LINK =
  'inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-5 font-medium text-accent-contrast hover:bg-accent-hover';

function Figures({ data }: { data: StatsDetails }) {
  const { summary } = data;
  const started = data.totalReviews > 0;
  const minutesCap = Math.round(data.limits.answerCapMs / 1000);
  return (
    <div className="space-y-8">
      <section aria-labelledby="now" className="space-y-4">
        <h2 id="now" className="text-xl font-semibold">
          Right now
        </h2>
        {summary.totalCards === 0 && !started && (
          <Card className="flex flex-wrap items-center justify-between gap-4">
            <p>You have no cards yet, so there is nothing to count.</p>
            <Link to="/add" className={LINK}>
              Add vocabulary
            </Link>
          </Card>
        )}
        {summary.totalCards > 0 && !started && (
          <Card className="flex flex-wrap items-center justify-between gap-4">
            <p>You have not reviewed anything yet. Charts appear after your first session.</p>
            <Link to="/study" className={LINK}>
              Start studying
            </Link>
          </Card>
        )}
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile
            label="Due today"
            value={count(data.dueToday)}
            note={
              data.overdue > 0
                ? `${count(data.overdue)} left over from earlier days`
                : 'without new cards'
            }
          />
          <Tile
            label="Reviewed today"
            value={count(summary.reviewsToday)}
            note={`${plural(summary.newToday, 'new card')} among them`}
          />
          <Tile
            label="Streak"
            value={plural(summary.streakDays, 'day')}
            note={[`longest: ${plural(summary.longestStreakDays, 'day')}`, restDayText(data.streak)]
              .filter(Boolean)
              .join('. ')}
          />
          <Tile
            label="Retention, 30 days"
            value={summary.retention === null ? 'Not enough data' : percent(summary.retention)}
            small={summary.retention === null}
            note={
              summary.retention === null
                ? `${data.retention30.reviews} of ${data.limits.retention30} answers needed`
                : `${count(data.retention30.passed)} of ${count(data.retention30.reviews)} answers`
            }
          />
        </dl>
        <div className="grid gap-4 lg:grid-cols-2">
          <CardStages data={data} />
          <Levels data={data} />
        </div>
        {summary.totalCards > 0 && <Forecast data={data} />}
      </section>

      {started && (
        <>
          <section aria-labelledby="year" className="space-y-4">
            <h2 id="year" className="text-xl font-semibold">
              Past year
            </h2>
            <Heatmap days={data.days} restDays={data.streak.restDays} />
          </section>
          <History data={data} />
          <section aria-labelledby="words" className="space-y-4">
            <h2 id="words" className="text-xl font-semibold">
              Words that need attention
            </h2>
            <div className="grid gap-4 md:grid-cols-2">
              <WordList
                title="Hardest words"
                hint={`Highest share of Again among all answers, for words with at least ${data.limits.hardest} answers.`}
                words={data.hardest}
                figure={(w) => `Again ${w.again} of ${w.reviews}`}
                empty={`No word has ${data.limits.hardest} answers and an Again among them yet.`}
              />
              <WordList
                title="Most forgotten words"
                hint="How often you answered Again on a word you had already learned. Again while still learning it does not count."
                words={data.mostForgotten}
                figure={(w) => `forgotten ${w.lapses}×`}
                empty="You have not forgotten a learned word yet."
              />
              <WordList
                title="Leeches"
                hint="Words marked as leeches because you forgot them as often as the leech limit in your settings. A better example or picture often helps more than another review."
                words={data.leeches}
                figure={(w) => `forgotten ${w.lapses}×`}
                empty="You have no leeches."
              />
            </div>
          </section>
        </>
      )}

      <section aria-labelledby="method" className="space-y-2 text-sm text-muted">
        <h2 id="method" className="font-semibold text-text">
          How these numbers are made
        </h2>
        <p>
          Everything about the past is counted from your review history. Undone answers are left
          out. A study day starts at {String(data.dayStartHour).padStart(2, '0')}:00 (
          {data.timeZone}); after a change of either setting, past days are regrouped too.
        </p>
        {data.streak.restDayOn && (
          <p>
            Your streak may skip one day in every week from Monday to Sunday. Such a rest day is not
            counted as a study day, and a second missed day in the same week ends the streak. Today
            stays open until it is over. The setting applies to your whole history.
          </p>
        )}
        <p>
          {data.time.timedReviews < data.totalReviews &&
            `${count(data.totalReviews - data.time.timedReviews)} of ${count(data.totalReviews)} answers have no recorded time and are missing from the study time. `}
          Answers longer than {minutesCap} seconds count as {minutesCap} seconds
          {data.time.cappedReviews > 0 && ` (${plural(data.time.cappedReviews, 'answer')} so far)`}.
          {data.importedReviews > 0 &&
            ` ${plural(data.importedReviews, 'answer')} came from an import.`}
        </p>
      </section>
    </div>
  );
}

function Tile({
  label,
  value,
  note,
  small,
}: {
  label: string;
  value: string;
  note: string;
  small?: boolean;
}) {
  return (
    <div className="flex flex-col rounded-card bg-surface p-4 shadow-card">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className={cn('mt-1 font-semibold', small ? 'text-lg' : 'text-2xl')}>{value}</dd>
      <dd className="mt-auto pt-1 text-sm text-muted">{note}</dd>
    </div>
  );
}

/** Labelled bars: name and number are always written, the bar only adds the proportion. */
function Bars({ rows }: { rows: { label: string; note?: string; value: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.label} className="space-y-1">
          <div className="flex items-baseline justify-between gap-3">
            <span>
              {r.label} {r.note && <span className="text-sm text-muted">{r.note}</span>}
            </span>
            <span className="font-semibold tabular-nums">{count(r.value)}</span>
          </div>
          <div aria-hidden className="h-2 rounded-r bg-surface-muted">
            <div
              className="h-2 rounded-r bg-accent forced-colors:bg-[CanvasText]"
              style={{ width: `${(r.value / max) * 100}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

function CardStages({ data }: { data: StatsDetails }) {
  const { cards, limits, summary } = data;
  return (
    <Card className="space-y-4">
      <h3 className="text-lg font-semibold">Your cards</h3>
      <p className="text-sm text-muted">
        {plural(summary.totalCards, 'card')} from {plural(summary.totalNotes, 'word')}. A word can
        have more than one card.
      </p>
      <Bars
        rows={[
          { label: 'New', note: 'never studied', value: cards.new },
          { label: 'Learning', note: 'short steps, minutes apart', value: cards.learning },
          { label: 'Young', note: `interval under ${limits.matureDays} days`, value: cards.young },
          {
            label: 'Mature',
            note: `interval of ${limits.matureDays} days or more`,
            value: cards.mature,
          },
        ]}
      />
      {cards.suspended > 0 && (
        <p className="text-sm text-muted">
          {plural(cards.suspended, 'suspended card')} included above, but never due.
        </p>
      )}
    </Card>
  );
}

function Levels({ data }: { data: StatsDetails }) {
  const levels = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'unknown'];
  const rows = levels.flatMap((level) => {
    const value = data.summary.byLevel[level] ?? 0;
    return value > 0 ? [{ label: level === 'unknown' ? 'No level' : level, value }] : [];
  });
  return (
    <Card className="space-y-4">
      <h3 className="text-lg font-semibold">Words by level</h3>
      <p className="text-sm text-muted">
        {data.notesWithEstimatedLevel > 0
          ? `${plural(data.notesWithEstimatedLevel, 'level')} estimated, not taken from an official list.`
          : 'The CEFR level saved with each word.'}
      </p>
      {rows.length > 0 ? <Bars rows={rows} /> : <p className="text-muted">No words yet.</p>}
    </Card>
  );
}

function Forecast({ data }: { data: StatsDetails }) {
  const { forecast } = data.summary;
  const sum = (n: number) => forecast.slice(0, n).reduce((a, d) => a + d.due, 0);
  return (
    <TimeChart
      title="Coming up"
      anchor="start"
      hint="Reviews already scheduled for the next 30 days, if you study every day. New cards and cards that come back after a review will add to this."
      kind="column"
      headers={['Day', 'Due']}
      points={forecast.map((d, i) => ({
        key: d.date,
        tick: i === 0 ? 'Today' : dayShort(d.date),
        label: i === 0 ? 'Today, leftovers included' : dayLong(d.date),
        value: d.due,
        text: `${count(d.due)} due`,
      }))}
      formatTick={count}
      empty={sum(30) === 0 ? 'No reviews are scheduled in the next 30 days.' : undefined}
    >
      <p>
        <span className="font-semibold">{count(sum(7))}</span> in the next 7 days,{' '}
        <span className="font-semibold">{count(sum(30))}</span> in the next 30 days
      </p>
    </TimeChart>
  );
}

const RANGES = [
  { days: 30, label: '30 days' },
  { days: 91, label: '3 months' },
  { days: 365, label: '1 year' },
];

function History({ data }: { data: StatsDetails }) {
  const [range, setRange] = useState(30);
  const settings = useSettings();
  const daily = range === 30;
  const days = data.days.slice(-range);
  const weeks = data.weeks.slice(-Math.ceil(range / 7));
  const lastWeek = weeks.at(-1);
  const buckets = daily
    ? days.map((d) => ({ ...d, key: d.date, label: dayLong(d.date) }))
    : weeks.map((w) => ({
        ...w,
        key: w.start,
        label: `Week from ${dayShort(w.start)}${w === lastWeek ? ' (still running)' : ''}`,
      }));
  const points = (value: (b: Activity) => number | null, text: (b: Activity) => string): Point[] =>
    buckets.map((b) => ({
      key: b.key,
      tick: dayShort(b.key),
      label: b.label,
      value: value(b),
      text: text(b),
    }));
  const unit = daily ? 'day' : 'week';
  const minimum = daily ? data.limits.retentionDay : data.limits.retentionWeek;
  const totalMs = buckets.reduce((n, b) => n + b.studyMs, 0);
  const totalReviews = buckets.reduce((n, b) => n + b.reviews, 0);
  const target = settings.data?.desiredRetention;
  const newWords = days.at(-1)!.words - days[0]!.words;

  return (
    <section aria-labelledby="history" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="history" className="text-xl font-semibold">
          Over time
        </h2>
        <fieldset className="flex rounded-xl border border-border bg-surface p-1">
          <legend className="sr-only">Period</legend>
          {RANGES.map((r) => (
            <label
              key={r.days}
              className={cn(
                'flex min-h-11 cursor-pointer items-center rounded-lg px-4 text-sm font-medium has-focus-visible:outline-3 has-focus-visible:outline-focus',
                range === r.days
                  ? 'bg-accent-soft underline decoration-2 underline-offset-4'
                  : 'text-muted hover:text-text',
              )}
            >
              <input
                type="radio"
                name="period"
                className="sr-only"
                checked={range === r.days}
                onChange={() => setRange(r.days)}
              />
              {r.label}
            </label>
          ))}
        </fieldset>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <TimeChart
          title={`Reviews per ${unit}`}
          hint={`${plural(totalReviews, 'answer')} in this period, repeats of the same card included.`}
          kind="column"
          headers={[daily ? 'Day' : 'Week', 'Reviews']}
          points={points(
            (b) => b.reviews,
            (b) =>
              b.reviews === 0
                ? 'no reviews'
                : `${plural(b.reviews, 'review')}, ${count(b.correct)} not Again`,
          )}
          formatTick={count}
        />
        <TimeChart
          title={`Retention per ${unit}`}
          hint={`Share of answers other than Again on cards you had already learned. New cards and learning steps are left out. A ${unit} needs at least ${minimum} such answers.`}
          kind="line"
          max={1}
          headers={[daily ? 'Day' : 'Week', 'Retention']}
          formatTick={percent}
          target={target ? { value: target, label: `Your target: ${percent(target)}` } : undefined}
          points={points(
            (b) => b.retention,
            (b) =>
              b.retention === null
                ? `not enough data (${plural(b.retentionReviews, 'answer')})`
                : `${percent(b.retention)} (${b.retentionPassed} of ${b.retentionReviews})`,
          )}
          empty={
            buckets.every((b) => b.retention === null)
              ? `Not enough data yet: no ${unit} in this period has ${minimum} answers on learned cards.`
              : undefined
          }
        />
        <TimeChart
          title={`Study time per ${unit}`}
          hint={`${duration(totalMs)} in this period: the time from seeing a card to rating it.`}
          kind="column"
          headers={[daily ? 'Day' : 'Week', 'Time']}
          points={points(
            (b) => b.studyMs / 60_000,
            (b) => (b.studyMs === 0 ? 'no time recorded' : duration(b.studyMs)),
          )}
          formatTick={(v) => `${count(v)} min`}
          empty={totalMs === 0 ? 'No study time was recorded in this period.' : undefined}
        />
        <TimeChart
          title="Vocabulary growth"
          hint={`Words you have answered at least once, added up. ${plural(newWords, 'new word')} since ${dayShort(days[0]!.date)}. Words you deleted later still count.`}
          kind="line"
          headers={['Day', 'Words']}
          points={days.map((d) => ({
            key: d.date,
            tick: dayShort(d.date),
            label: dayLong(d.date),
            value: d.words,
            text: plural(d.words, 'word'),
          }))}
          formatTick={count}
        />
      </div>
    </section>
  );
}

function WordList({
  title,
  hint,
  words,
  figure,
  empty,
}: {
  title: string;
  hint: string;
  words: StatsWord[];
  figure: (w: StatsWord) => ReactNode;
  empty: string;
}) {
  const settings = useSettings();
  const [all, setAll] = useState(false);
  const shown = all ? words : words.slice(0, 5);
  return (
    <Card className="min-w-0 space-y-3" role="group" aria-label={title}>
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="text-sm text-muted">{hint}</p>
      {words.length === 0 && <p className="text-muted">{empty}</p>}
      <ul className="divide-y divide-border">
        {shown.map((w) => (
          <li key={w.noteId}>
            <Link
              to={`/decks/${w.deckId}`}
              className="flex min-h-14 items-center justify-between gap-3 rounded-lg px-1 py-2 hover:bg-surface-muted"
            >
              <span className="min-w-0">
                {w.article ? (
                  <GermanNoun
                    article={w.article}
                    word={w.german}
                    colored={settings.data?.articleColors ?? true}
                  />
                ) : (
                  <span lang="de" className="font-semibold">
                    {w.german}
                  </span>
                )}
                <span className="block truncate text-sm text-muted">{w.english}</span>
              </span>
              <span className="shrink-0 text-sm tabular-nums">{figure(w)}</span>
            </Link>
          </li>
        ))}
      </ul>
      {words.length > 5 && (
        <Button variant="ghost" onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? 'Show fewer' : `Show all ${words.length}`}
        </Button>
      )}
    </Card>
  );
}
