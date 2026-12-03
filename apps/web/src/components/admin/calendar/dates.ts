import { Temporal } from 'temporal-polyfill';

// Date helpers for the admin calendar. Dates are `YYYY-MM-DD` in the salon timezone; the
// math runs in UTC so the browser's own timezone never shifts a day.

export type CalendarView = 'day' | 'week' | 'month';

const DAY_MS = 24 * 60 * 60 * 1000;
const toUtc = (date: string) => Date.parse(`${date}T00:00:00Z`);
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function addDays(date: string, days: number): string {
  return fromUtc(toUtc(date) + days * DAY_MS);
}

/** Same day of month `delta` months later, clamped to the month's length. */
export function addMonths(date: string, delta: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + delta, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

/** Previous / next period of the view. */
export function shiftDate(view: CalendarView, date: string, delta: number): string {
  if (view === 'day') return addDays(date, delta);
  if (view === 'week') return addDays(date, 7 * delta);
  return addMonths(date, delta);
}

/** Monday of the week containing `date`. */
export function startOfWeek(date: string): string {
  const weekday = (new Date(toUtc(date)).getUTCDay() + 6) % 7; // 0 = Monday
  return addDays(date, -weekday);
}

/** Local date (`YYYY-MM-DD`) of an instant in a timezone. */
export function localDateOf(instant: string | Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(instant));
}

const fmt = (date: string, locale: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(toUtc(date));

/** Toolbar title: `wtorek, 1 grudnia` · `30 lis – 6 gru 2026` · `grudzień 2026`. */
export function viewTitle(view: CalendarView, date: string, locale: string): string {
  if (view === 'day') return fmt(date, locale, { weekday: 'long', day: 'numeric', month: 'long' });
  if (view === 'month') return fmt(date, locale, { month: 'long', year: 'numeric' });
  const start = startOfWeek(date);
  const end = addDays(start, 6);
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).formatRange(toUtc(start), toUtc(end));
}

/** `HH:MM` → minutes since midnight. */
const minutes = (time: string) => {
  const [h, m] = time.split(':').map(Number) as [number, number];
  return h * 60 + m;
};
const hhmm = (total: number) =>
  `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}:00`;

/**
 * Visible hours of the time grid: from one hour before the earliest opening to one hour after
 * the latest closing (whole hours), so bookings just outside working hours stay visible.
 * Falls back to 08:00–20:00 without working days.
 */
export function visibleHours(days: { isWorking: boolean; start: string; end: string }[]): {
  slotMinTime: string;
  slotMaxTime: string;
} {
  const working = days.filter((d) => d.isWorking);
  if (working.length === 0) return { slotMinTime: '08:00:00', slotMaxTime: '20:00:00' };
  const open = Math.min(...working.map((d) => minutes(d.start)));
  const close = Math.max(...working.map((d) => minutes(d.end)));
  return {
    slotMinTime: hhmm(Math.max(0, Math.floor(open / 60) * 60 - 60)),
    slotMaxTime: hhmm(Math.min(24 * 60, Math.ceil(close / 60) * 60 + 60)),
  };
}

/** Local date + `HH:MM` in the salon timezone → UTC ISO instant (DST-safe). */
export function zonedToInstant(date: string, time: string, timeZone: string): string {
  return Temporal.PlainDateTime.from(`${date}T${time}`)
    .toZonedDateTime(timeZone, { disambiguation: 'compatible' })
    .toInstant()
    .toString();
}

/** UTC instant → local date and `HH:MM` in the salon timezone. */
export function instantToLocal(instant: string, timeZone: string): { date: string; time: string } {
  const zoned = Temporal.Instant.from(new Date(instant).toISOString()).toZonedDateTimeISO(timeZone);
  return {
    date: zoned.toPlainDate().toString(),
    time: zoned.toPlainTime().toString({ smallestUnit: 'minute' }),
  };
}

/**
 * Default range for a new time block on `date`: today → the next full hour, other days → 09:00;
 * one hour long.
 */
export function defaultBlockRange(
  date: string,
  timeZone: string,
  now: Date = new Date(),
): { start: string; end: string } {
  let start: string;
  if (date === localDateOf(now, timeZone)) {
    const next = Temporal.Instant.from(now.toISOString())
      .toZonedDateTimeISO(timeZone)
      .round({ smallestUnit: 'hour', roundingMode: 'ceil' });
    start = next.toInstant().toString();
  } else {
    start = zonedToInstant(date, '09:00', timeZone);
  }
  return { start, end: new Date(Date.parse(start) + 60 * 60_000).toISOString() };
}

/**
 * Default start of a new manual booking on `date` (ticket 14): today → the next 15-minute
 * mark; other days → the start of that weekday's working hours, 09:00 on a non-working day.
 */
export function defaultBookingStart(
  date: string,
  timeZone: string,
  days: { weekday: number; isWorking: boolean; start: string }[],
  now: Date = new Date(),
): string {
  if (date === localDateOf(now, timeZone)) {
    return Temporal.Instant.from(now.toISOString())
      .toZonedDateTimeISO(timeZone)
      .round({ smallestUnit: 'minute', roundingIncrement: 15, roundingMode: 'ceil' })
      .toInstant()
      .toString();
  }
  const weekday = Temporal.PlainDate.from(date).dayOfWeek;
  const day = days.find((d) => d.weekday === weekday);
  return zonedToInstant(date, day?.isWorking ? day.start : '09:00', timeZone);
}
