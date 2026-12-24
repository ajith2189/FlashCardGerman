/**
 * Study-day keys ("2026-03-29") for statistics. A review belongs to the study day whose window
 * [studyDayStart, studyDayEnd) of @gvs/study contains it, in the user's time zone. The key is the calendar date on
 * which that window starts. Tests check both definitions against each other across DST changes.
 */
import { validTimeZone } from '@gvs/study';

const SLOT_MS = 15 * 60_000;
const DAY_MS = 86_400_000;

/**
 * Returns a cached function instant -> study-day key. All real UTC offsets are multiples of 15 minutes.
 *
 * Asking Intl is slow, and a long history has tens of thousands of different quarters of an hour. So the offset is asked
 * for once per UTC day; only on days on which it changes (clock changes) it is asked for each quarter of an hour.
 */
export function createDayKey(timeZone: string, dayStartHour: number): (at: Date) => string {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: validTimeZone(timeZone),
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  /** Local wall-clock time minus UTC at a quarter of an hour. */
  const offsetAt = (slotStart: number) => {
    const p: Record<string, number> = {};
    for (const x of format.formatToParts(slotStart)) if (x.type !== 'literal') p[x.type] = +x.value;
    return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!) - slotStart;
  };
  const startMs = dayStartHour * 3_600_000;
  const dayOffsets = new Map<number, number | null>();
  const cache = new Map<number, string>();
  return (at) => {
    const slot = Math.floor(at.getTime() / SLOT_MS);
    let key = cache.get(slot);
    if (key === undefined) {
      const slotStart = slot * SLOT_MS;
      const day = Math.floor(slotStart / DAY_MS);
      let offset = dayOffsets.get(day);
      if (offset === undefined) {
        const [first, last] = [offsetAt(day * DAY_MS), offsetAt((day + 1) * DAY_MS)];
        offset = first === last ? first : null;
        dayOffsets.set(day, offset);
      }
      // Before the day-start hour the previous calendar day's study day is still running.
      key = new Date(slotStart + (offset ?? offsetAt(slotStart)) - startMs)
        .toISOString()
        .slice(0, 10);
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

/** "2026-12-21" (any day of the week) -> "2026-W52". The ISO year is the year of the week's Thursday. */
export function isoWeekOf(key: string): string {
  const thursday = addDays(weekStart(key), 3);
  const year = thursday.slice(0, 4);
  const days = (Date.parse(thursday) - Date.parse(`${year}-01-01`)) / 86_400_000;
  return `${year}-W${String(Math.floor(days / 7) + 1).padStart(2, '0')}`;
}

/** The Monday of an ISO week "2026-W52", or null if the year has no such week. */
export function mondayOf(week: string): string | null {
  const [year, number] = week.split('-W');
  // 4 January is always in week 1.
  const monday = addDays(weekStart(`${year}-01-04`), (Number(number) - 1) * 7);
  return isoWeekOf(monday) === week ? monday : null;
}
