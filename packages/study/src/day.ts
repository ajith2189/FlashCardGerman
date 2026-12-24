/**
 * Study-day helpers. A "study day" starts at `dayStartHour` (default 04:00) in the user's time zone
 * (`timeZone` setting, default Europe/Berlin; an invalid zone falls back to UTC). All functions are pure.
 */

/** Creating a formatter is far slower than using it. */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

function parts(date: Date, timeZone: string) {
  const f = formatter(timeZone);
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
    formatter(timeZone);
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

const DAY_MS = 24 * 3600_000;

/**
 * The instant at which wall-clock time y-m-d hour:00 occurs in `timeZone`. A time that occurs twice (clocks go
 * back) means the first one; a time that is skipped (clocks go forward) resolves forward, 02:00 to 03:00.
 */
function zonedInstant(y: number, m: number, d: number, hour: number, timeZone: string): Date {
  const wall = Date.UTC(y, m - 1, d, hour, 0, 0);
  // The offsets on both sides of a clock change that could affect this time.
  const before = offsetMs(new Date(wall - DAY_MS), timeZone);
  const after = offsetMs(new Date(wall + DAY_MS), timeZone);
  const isAt = (offset: number) => offsetMs(new Date(wall - offset), timeZone) === offset;
  // Neither fits when the time was skipped: counting on with the old offset lands behind the gap.
  return new Date(wall - (!isAt(before) && isAt(after) ? after : before));
}

/** `dayStartHour` o'clock on the calendar day of the study day containing `now`, or `plusDays` later. */
function studyDayBoundary(now: Date, timeZone: string, dayStartHour: number, plusDays: number) {
  const tz = validTimeZone(timeZone);
  const p = parts(now, tz);
  // Before the day-start hour we are still in the previous calendar day's study day.
  const day = p.day - (p.hour < dayStartHour ? 1 : 0) + plusDays;
  const date = new Date(Date.UTC(p.year, p.month - 1, day));
  return zonedInstant(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
    dayStartHour,
    tz,
  );
}

/** Start (inclusive) of the study day that contains `now`. */
export function studyDayStart(now: Date, timeZone: string, dayStartHour: number): Date {
  return studyDayBoundary(now, timeZone, dayStartHour, 0);
}

/** Start of the next study day (exclusive end of the current one). Handles 23/25-hour DST days. */
export function studyDayEnd(now: Date, timeZone: string, dayStartHour: number): Date {
  return studyDayBoundary(now, timeZone, dayStartHour, 1);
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
