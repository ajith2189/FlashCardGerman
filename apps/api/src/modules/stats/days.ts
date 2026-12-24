/**
 * Study-day keys ("2026-03-29") for statistics. A review belongs to the study day whose window
 * [studyDayStart, studyDayEnd) of @gvs/study contains it, in the user's time zone. The key is the calendar date on
 * which that window starts. Tests check both definitions against each other across DST changes.
 */
import { validTimeZone } from '@gvs/study';

const SLOT_MS = 15 * 60_000;

/** Returns a cached function instant -> study-day key. All real UTC offsets are multiples of 15 minutes. */
export function createDayKey(timeZone: string, dayStartHour: number): (at: Date) => string {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: validTimeZone(timeZone),
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
  });
  const cache = new Map<number, string>();
  return (at) => {
    const slot = Math.floor(at.getTime() / SLOT_MS);
    let key = cache.get(slot);
    if (key === undefined) {
      const p: Record<string, number> = {};
      for (const x of format.formatToParts(at)) if (x.type !== 'literal') p[x.type] = +x.value;
      // Before the day-start hour the previous calendar day's study day is still running.
      const back = p.hour! < dayStartHour ? 1 : 0;
      key = new Date(Date.UTC(p.year!, p.month! - 1, p.day! - back)).toISOString().slice(0, 10);
      cache.set(slot, key);
    }
    return key;
  };
}

/** Pure calendar arithmetic on keys (no time zone involved, so DST cannot shift it). */
export function addDays(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The Monday (ISO week) of the week that contains `key`. */
export function weekStart(key: string): string {
  const weekday = (new Date(`${key}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(key, -weekday);
}
