import { useCallback, useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { niceMax } from './format';

/** Width of an element, so charts are drawn 1:1 and their text never scales. */
export function useWidth<T extends HTMLElement>(fallback = 640) {
  const [width, setWidth] = useState(fallback);
  // A callback ref, because the element may appear later (a chart that had no data at first).
  const ref = useCallback((el: T | null) => {
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export interface Point {
  key: string;
  /** Short axis label. */
  tick: string;
  /** Full label for the readout and the table. */
  label: string;
  value: number | null;
  /** The value in words, e.g. "12 reviews" or "not enough data (3 answers)". */
  text: string;
}

const HEIGHT = 180;
const TOP = 10;
const BOTTOM = 24;
const LEFT = 44;
const RIGHT = 12;

/**
 * One series over time as columns or a line. Values are readable three ways: the axis, a readout that follows the
 * pointer, finger or arrow keys, and a table. Text stays in text colours; nothing depends on colour.
 */
export function TimeChart({
  title,
  hint,
  points,
  kind,
  max,
  formatTick = String,
  target,
  headers,
  anchor = 'end',
  empty,
  children,
}: {
  title: string;
  hint: ReactNode;
  points: Point[];
  kind: 'column' | 'line';
  /** Fixed axis end; by default a round number above the data. */
  max?: number;
  formatTick?: (value: number) => string;
  target?: { value: number; label: string };
  headers: [string, string];
  /** The end that matters: selected at first, and always labelled on the axis. */
  anchor?: 'start' | 'end';
  /** Shown instead of the plot when there is nothing meaningful to draw. */
  empty?: string;
  children?: ReactNode;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [selected, setSelected] = useState<number>();
  const active = Math.min(
    selected ?? (anchor === 'start' ? 0 : points.length - 1),
    points.length - 1,
  );
  const top = max ?? niceMax(Math.max(0, ...points.map((p) => p.value ?? 0)));
  const plotW = Math.max(width - LEFT - RIGHT, 10);
  const plotH = HEIGHT - TOP - BOTTOM;
  const band = plotW / Math.max(points.length, 1);
  const x = (i: number) => LEFT + band * (i + 0.5);
  const y = (v: number) => TOP + plotH * (1 - v / top);
  const base = TOP + plotH;
  const barW = Math.min(24, Math.max(1, band - 2));
  const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(plotW / 72))));
  const point = points[active];

  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.floor((e.clientX - box.left - LEFT) / band);
    setSelected(Math.min(points.length - 1, Math.max(0, i)));
  };

  // Consecutive known values form one line; a gap stays a gap.
  const runs: number[][] = [];
  points.forEach((p, i) => {
    if (p.value === null) return;
    const last = runs.at(-1);
    if (last && last.at(-1) === i - 1) last.push(i);
    else runs.push([i]);
  });

  return (
    <ChartCard
      title={title}
      hint={hint}
      headers={headers}
      rows={points.map((p) => [p.label, p.text])}
    >
      {children}
      {empty ? (
        <p className="rounded-xl bg-surface-muted px-4 py-6 text-muted">{empty}</p>
      ) : (
        <>
          <Readout label={point?.label} text={point?.text} />
          <div
            ref={ref}
            {...cursorProps(title, active, points.length, point, setSelected)}
            onPointerDown={pick}
            onPointerMove={pick}
            className="touch-pan-y rounded-lg select-none"
          >
            <svg width={width} height={HEIGHT} aria-hidden className="block max-w-full">
              {[0, top / 2, top].map((v) => (
                <g key={v}>
                  <line
                    x1={LEFT}
                    x2={width - RIGHT}
                    y1={y(v)}
                    y2={y(v)}
                    className="stroke-border"
                    strokeWidth={1}
                  />
                  <text
                    x={LEFT - 8}
                    y={y(v)}
                    dy="0.32em"
                    textAnchor="end"
                    className="fill-muted text-xs tabular-nums"
                  >
                    {formatTick(v)}
                  </text>
                </g>
              ))}
              {point && (
                <line
                  x1={x(active)}
                  x2={x(active)}
                  y1={TOP}
                  y2={base}
                  className="stroke-muted"
                  strokeWidth={1}
                />
              )}
              {kind === 'column'
                ? points.map((p, i) =>
                    p.value ? (
                      <path
                        key={p.key}
                        d={columnPath(x(i) - barW / 2, y(p.value), barW, base)}
                        className={i === active ? 'fill-accent-hover' : 'fill-accent'}
                      />
                    ) : null,
                  )
                : runs.map((run) => {
                    const path = run
                      .map((i, n) => `${n ? 'L' : 'M'}${x(i)},${y(points[i]!.value!)}`)
                      .join('');
                    return (
                      <g key={run[0]}>
                        {run.length > 1 && (
                          <>
                            {max === undefined && (
                              <path
                                d={`${path}L${x(run.at(-1)!)},${base}L${x(run[0]!)},${base}Z`}
                                className="fill-accent opacity-10"
                              />
                            )}
                            <path
                              d={path}
                              className="fill-none stroke-accent"
                              strokeWidth={2}
                              strokeLinejoin="round"
                              strokeLinecap="round"
                            />
                          </>
                        )}
                        {run
                          .filter((i) => run.length === 1 || i === active)
                          .map((i) => (
                            <circle
                              key={i}
                              cx={x(i)}
                              cy={y(points[i]!.value!)}
                              r={4}
                              className="fill-accent stroke-surface"
                              strokeWidth={2}
                            />
                          ))}
                      </g>
                    );
                  })}
              {target && (
                <line
                  x1={LEFT}
                  x2={width - RIGHT}
                  y1={y(target.value)}
                  y2={y(target.value)}
                  className="stroke-muted"
                  strokeWidth={1.5}
                  strokeDasharray="6 4"
                />
              )}
              {points.map((p, i) =>
                (anchor === 'start' ? i : points.length - 1 - i) % every === 0 ? (
                  <text
                    key={p.key}
                    x={Math.min(x(i), width - RIGHT - 16)}
                    y={HEIGHT - 6}
                    textAnchor="middle"
                    className="fill-muted text-xs"
                  >
                    {p.tick}
                  </text>
                ) : null,
              )}
            </svg>
          </div>
          {target && (
            <p className="flex items-center gap-2 text-sm text-muted">
              <span aria-hidden className="w-6 border-t-2 border-dashed border-muted" />
              {target.label}
            </p>
          )}
        </>
      )}
    </ChartCard>
  );
}

/** A column with a rounded top and a square foot. */
function columnPath(x: number, y: number, w: number, base: number): string {
  const r = Math.min(4, w / 2, Math.max(0, base - y));
  return `M${x},${base}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${base}Z`;
}

/** The chart is one focusable control: arrow keys move through the values, screen readers hear each one. */
export function cursorProps(
  title: string,
  active: number,
  length: number,
  point: { label: string; text: string } | undefined,
  select: (index: number) => void,
  steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1 },
) {
  return {
    tabIndex: 0,
    role: 'slider',
    'aria-label': `${title}: chart, use the arrow keys to read the values`,
    'aria-valuemin': 0,
    'aria-valuemax': Math.max(0, length - 1),
    'aria-valuenow': active,
    'aria-valuetext': point ? `${point.label}: ${point.text}` : '',
    onKeyDown: (e: KeyboardEvent) => {
      const next =
        e.key === 'Home' ? 0 : e.key === 'End' ? length - 1 : active + (steps[e.key] ?? NaN);
      if (Number.isNaN(next)) return;
      e.preventDefault();
      select(Math.min(length - 1, Math.max(0, next)));
    },
  };
}

export function Readout({ label, text }: { label?: string; text?: string }) {
  return (
    <p className="min-h-6 text-sm" data-testid="readout">
      <span className="font-semibold">{text}</span> <span className="text-muted">{label}</span>
    </p>
  );
}

/** Card frame shared by all charts: title, definition of the number, plot, and the same data as a table. */
export function ChartCard({
  title,
  hint,
  headers,
  rows,
  children,
}: {
  title: string;
  hint: ReactNode;
  headers: [string, string];
  rows: [string, string][];
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Card className="min-w-0 space-y-3" role="group" aria-label={title}>
      <h3 className="text-lg font-semibold">{title}</h3>
      <p className="text-sm text-muted">{hint}</p>
      {children}
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-lg text-sm font-medium text-muted hover:text-text">
          {open ? 'Hide table' : 'Show as table'}
        </summary>
        {open && (
          <div className="max-h-72 overflow-auto rounded-xl border border-border" tabIndex={0}>
            <table className="w-full text-left text-sm">
              <caption className="sr-only">{title}</caption>
              <thead className="sticky top-0 bg-surface-muted">
                <tr>
                  {headers.map((h) => (
                    <th key={h} scope="col" className="px-3 py-2 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(([label, value]) => (
                  <tr key={label} className="border-t border-border">
                    <th scope="row" className="px-3 py-2 font-normal text-muted">
                      {label}
                    </th>
                    <td className="px-3 py-2 tabular-nums">{value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </Card>
  );
}
