import { useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { DayStats } from './api';
import { ChartCard, Readout, cursorProps, useWidth } from './chart';
import { dayLong, heatSteps, monthShort, plural } from './format';

const GAP = 2;
const LEFT = 32;
const TOP = 18;
/** Share of the accent colour per step; checked for even steps and contrast on both card colours. */
const SHADES = [45, 63, 81, 100];

const shade = (level: number, levels: number) =>
  level === 0
    ? 'var(--surface-muted)'
    : `color-mix(in oklab, var(--accent) ${SHADES[SHADES.length - 1 - (levels - level)]}%, var(--surface))`;

/** One square per study day of the last year; columns are weeks from Monday to Sunday. */
export function Heatmap({ days, restDays }: { days: DayStats[]; restDays: string[] }) {
  const [ref, width] = useWidth<HTMLDivElement>(760);
  const [selected, setSelected] = useState(days.length - 1);
  const first = days[0];
  const offset = first ? (new Date(`${first.date}T00:00:00Z`).getUTCDay() + 6) % 7 : 0;
  const weeks = Math.ceil((offset + days.length) / 7);
  // On narrow screens the squares keep a readable size and the year scrolls sideways.
  const cell = Math.min(18, Math.max(11, Math.floor((width - LEFT) / weeks)));
  const at = (i: number) => ({
    x: LEFT + Math.floor((i + offset) / 7) * cell,
    y: TOP + ((i + offset) % 7) * cell,
  });
  const steps = heatSteps(Math.max(0, ...days.map((d) => d.reviews)));
  const levelOf = (n: number) => (n === 0 ? 0 : steps.findIndex((s) => n <= s) + 1);

  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The newest weeks are on the right: show them first.
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, [cell]);

  const rested = new Set(restDays);
  const describe = (d: DayStats) => ({
    label: dayLong(d.date),
    text:
      d.reviews > 0
        ? plural(d.reviews, 'review')
        : rested.has(d.date)
          ? 'rest day, your streak went on'
          : 'no reviews',
  });
  const day = days[selected];
  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const column = Math.floor((e.clientX - box.left - LEFT) / cell);
    const row = Math.floor((e.clientY - box.top - TOP) / cell);
    const i = column * 7 + row - offset;
    if (column >= 0 && row >= 0 && row < 7 && days[i]) setSelected(i);
  };

  return (
    <ChartCard
      title="Review calendar"
      hint="Every answer that was not undone, per study day, over the last year. Darker or stronger squares mean more reviews."
      headers={['Day', 'Reviews']}
      rows={days
        .filter((d) => d.reviews > 0)
        .reverse()
        .map((d) => [describe(d).label, describe(d).text])}
    >
      <Readout {...(day ? describe(day) : {})} />
      <div ref={ref}>
        <div ref={scroller} className="overflow-x-auto pb-1">
          <div
            {...cursorProps(
              'Review calendar',
              selected,
              days.length,
              day && describe(day),
              setSelected,
              { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 },
            )}
            onPointerDown={pick}
            onPointerMove={(e) => e.pointerType === 'mouse' && pick(e)}
            className="w-max rounded-lg"
          >
            <svg width={LEFT + weeks * cell} height={TOP + 7 * cell} aria-hidden className="block">
              {['Mon', 'Wed', 'Fri'].map((name, i) => (
                <text
                  key={name}
                  x={0}
                  y={TOP + (i * 2 + 0.5) * cell}
                  dy="0.32em"
                  className="fill-muted text-[0.6875rem]"
                >
                  {name}
                </text>
              ))}
              {days.map((d, i) =>
                // A month is named at its first Monday-to-Sunday column.
                d.date.endsWith('-01') && at(i).x < LEFT + (weeks - 2) * cell ? (
                  <text key={d.date} x={at(i).x} y={11} className="fill-muted text-[0.6875rem]">
                    {monthShort(d.date)}
                  </text>
                ) : null,
              )}
              {days.map((d, i) => (
                <rect
                  key={d.date}
                  {...at(i)}
                  width={cell - GAP}
                  height={cell - GAP}
                  rx={2}
                  style={{ fill: shade(levelOf(d.reviews), steps.length) }}
                  className={
                    i === selected
                      ? 'stroke-text'
                      : rested.has(d.date)
                        ? 'stroke-accent'
                        : undefined
                  }
                  strokeWidth={i === selected || rested.has(d.date) ? 1.5 : 0}
                />
              ))}
            </svg>
          </div>
        </div>
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted" aria-label="Legend">
        {[0, ...steps].map((s, i) => (
          <li key={s} className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="size-3 rounded-sm"
              style={{ background: shade(i, steps.length) }}
            />
            {i === 0 ? 'None' : rangeLabel(i === 1 ? 1 : steps[i - 2]! + 1, s)}
          </li>
        ))}
        {rested.size > 0 && (
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="size-3 rounded-sm border-2 border-accent" />
            Rest day in your current streak
          </li>
        )}
      </ul>
    </ChartCard>
  );
}

const rangeLabel = (from: number, to: number) => (from === to ? String(to) : `${from} to ${to}`);
