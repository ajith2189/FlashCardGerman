/**
 * Study-day helpers. A "study day" starts at `dayStartHour` (default 04:00) in the user's time zone
 * (`timeZone` setting, default Europe/Berlin; an invalid zone falls back to UTC). All functions are pure.
 */

function parts(date: Date, timeZone: string) {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const o: Record<string, number> = {};
  for (const p of f.formatToParts(date)) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return o as {
    year: number;
    month: number;
    day: number;
    hour: number;
    minute: number;
    second: number;
  };
}

export function validTimeZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return timeZone;
  } catch {
    return 'UTC';
  }
}

/** Offset (ms) of `timeZone` from UTC at the instant `date`. */
function offsetMs(date: Date, timeZone: string): number {
  const p = parts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** The instant at which wall-clock time y-m-d hour:00 occurs in `timeZone` (DST gaps resolve forward). */
function zonedInstant(y: number, m: number, d: number, hour: number, timeZone: string): Date {
  const guess = Date.UTC(y, m - 1, d, hour, 0, 0);
  let t = guess - offsetMs(new Date(guess), timeZone);
  t = guess - offsetMs(new Date(t), timeZone);
  return new Date(t);
}

/** Start (inclusive) of the study day that contains `now`. */
export function studyDayStart(now: Date, timeZone: string, dayStartHour: number): Date {
  const tz = validTimeZone(timeZone);
  const p = parts(now, tz);
  // Before the day-start hour we are still in the previous calendar day's study day.
  const base = new Date(Date.UTC(p.year, p.month - 1, p.day - (p.hour < dayStartHour ? 1 : 0)));
  return zonedInstant(
    base.getUTCFullYear(),
    base.getUTCMonth() + 1,
    base.getUTCDate(),
    dayStartHour,
    tz,
  );
}

/** Start of the next study day (exclusive end of the current one). Handles 23/25-hour DST days. */
export function studyDayEnd(now: Date, timeZone: string, dayStartHour: number): Date {
  const tz = validTimeZone(timeZone);
  const start = studyDayStart(now, tz, dayStartHour);
  const p = parts(new Date(start.getTime() + 12 * 3600_000), tz);
  const next = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  return zonedInstant(
    next.getUTCFullYear(),
    next.getUTCMonth() + 1,
    next.getUTCDate(),
    dayStartHour,
    tz,
  );
}

export interface DailyLimits {
  newCardsPerDay: number;
  reviewsPerDay: number;
}

/** What is left of today's allowance after `newDone` / `reviewsDone` answers already given today. */
export function remainingAllowance(
  limits: DailyLimits,
  done: { newDone: number; reviewsDone: number },
): { new: number; review: number } {
  return {
    new: Math.max(0, limits.newCardsPerDay - done.newDone),
    review: Math.max(0, limits.reviewsPerDay - done.reviewsDone),
  };
}
