/** Day keys ("2026-03-29") are calendar dates, so they are formatted in UTC and never shift. */
const asDate = (key: string) => new Date(`${key}T00:00:00Z`);
const format = (options: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...options });
  return (key: string) => f.format(asDate(key));
};

export const dayShort = format({ day: 'numeric', month: 'short' });
export const dayLong = format({ weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
export const monthShort = format({ month: 'short' });

export const percent = (ratio: number) => `${Math.round(ratio * 100)}%`;
export const count = (n: number) => n.toLocaleString('en-GB');
export const plural = (n: number, one: string, many = `${one}s`) =>
  `${count(n)} ${n === 1 ? one : many}`;

export function duration(ms: number): string {
  if (ms > 0 && ms < 60_000) return 'under 1 min';
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${min} min`;
  return min % 60 === 0
    ? `${count(min / 60)} h`
    : `${count(Math.floor(min / 60))} h ${min % 60} min`;
}

/** Upper end of an axis with a clean middle tick. */
export function niceMax(max: number): number {
  if (max <= 2) return 2;
  const step = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 4, 6, 8, 10]) if (m * step >= max && (m * step) % 2 === 0) return m * step;
  return 10 * step;
}

/** Quarters of the busiest day, as whole numbers; fewer steps when the busiest day is small. */
export function heatSteps(max: number): number[] {
  return [...new Set([0.25, 0.5, 0.75, 1].map((q) => Math.ceil(max * q)))].filter((n) => n > 0);
}
