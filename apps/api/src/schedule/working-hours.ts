import {
  DEFAULT_WORKING_TIME,
  DEFAULT_WORKING_WEEKDAYS,
  type PublicOpeningHours,
  WEEKDAYS,
  type WorkingHours,
} from '@selfbook/contracts';

// Pure working-hours logic (spec §3), kept free of the database so the slot engine
// (ticket 06) and the tests can use it directly.

/** A stored interval: ISO weekday and local times as `HH:MM`. */
export interface IntervalRow {
  weekday: number;
  start: string;
  end: string;
}

export interface LocalInterval {
  start: string;
  end: string;
}

/** Postgres `time` comes back as `HH:MM:SS`; the API works with `HH:MM`. */
export function fromDbTime(value: string): string {
  return value.slice(0, 5);
}

/** ISO weekday (1 = Monday … 7 = Sunday) of a `YYYY-MM-DD` date. */
export function weekdayOf(date: string): number {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

/** Today's date (`YYYY-MM-DD`) in the given IANA timezone. */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * Stored intervals → the week as the admin edits it. A weekday without intervals is a day off
 * and gets the default hours pre-filled, so ticking the checkbox shows sensible times.
 */
export function toWorkingHours(rows: IntervalRow[]): WorkingHours {
  return {
    days: WEEKDAYS.map((weekday) => {
      const first = rows
        .filter((r) => r.weekday === weekday)
        .sort((a, b) => a.start.localeCompare(b.start))[0];
      return first
        ? { weekday, isWorking: true, start: first.start, end: first.end }
        : { weekday, isWorking: false, ...DEFAULT_WORKING_TIME };
    }),
  };
}

/** The week as the admin saved it → intervals to store (one per working weekday in R1). */
export function toIntervalRows(hours: WorkingHours): IntervalRow[] {
  return hours.days
    .filter((d) => d.isWorking)
    .map((d) => ({ weekday: d.weekday, start: d.start, end: d.end }));
}

/** Mon–Fri 09:00–18:00, the hours of a fresh installation. */
export function defaultIntervalRows(): IntervalRow[] {
  return DEFAULT_WORKING_WEEKDAYS.map((weekday) => ({ weekday, ...DEFAULT_WORKING_TIME }));
}

/** Opening hours for the landing: intervals of every weekday, Monday first. */
export function toOpeningHours(rows: IntervalRow[]): PublicOpeningHours {
  return {
    days: WEEKDAYS.map((weekday) => ({
      weekday,
      intervals: rows
        .filter((r) => r.weekday === weekday)
        .sort((a, b) => a.start.localeCompare(b.start))
        .map(({ start, end }) => ({ start, end })),
    })),
  };
}

/**
 * Local working intervals of one date: the weekday's intervals, or none on a day off.
 * Time blocks and bookings are subtracted later by the slot engine (ticket 06).
 */
export function workingIntervalsFor(
  date: string,
  rows: IntervalRow[],
  daysOff: ReadonlySet<string>,
): LocalInterval[] {
  if (daysOff.has(date)) return [];
  const weekday = weekdayOf(date);
  return rows
    .filter((r) => r.weekday === weekday)
    .sort((a, b) => a.start.localeCompare(b.start))
    .map(({ start, end }) => ({ start, end }));
}
