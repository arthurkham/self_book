// Month-calendar helpers for the guest slot picker. Dates are `YYYY-MM-DD` strings in the
// salon timezone; the calendar math runs in UTC so the visitor's own timezone never shifts a day.

const DAY_MS = 24 * 60 * 60 * 1000;

const toUtc = (date: string) => Date.parse(`${date}T00:00:00Z`);
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Weeks of a month (`YYYY-MM`), Monday first; days outside the month are `null`. */
export function monthGrid(month: string): (string | null)[][] {
  const first = toUtc(`${month}-01`);
  const firstWeekday = (new Date(first).getUTCDay() + 6) % 7; // 0 = Monday
  const [y, m] = month.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
  const cells: (string | null)[] = [
    ...Array<null>(firstWeekday).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => fromUtc(first + i * DAY_MS)),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7));
}

/** `2026-12` + 1 → `2027-01`. */
export function addMonths(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y!, m! - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

/** `2026-12-24` → `2026-12`. */
export const monthOf = (date: string) => date.slice(0, 7);

/** Today (`YYYY-MM-DD`) in an IANA timezone. */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Localized formatting of a salon-local date (rendered as UTC so the day never shifts). */
export function formatLocalDate(
  date: string,
  locale: string,
  options: Intl.DateTimeFormatOptions,
): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(toUtc(date));
}

/** Short weekday names, Monday first (`pon.`, `wt.` … / `Mon`, `Tue` …). */
export function weekdayHeaders(locale: string): string[] {
  const monday = Date.UTC(2026, 10, 23);
  return Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(
      monday + i * DAY_MS,
    ),
  );
}
