import type { Locale, PublicOpeningHours } from '@selfbook/contracts';

/** A Monday, used to get localized weekday names from `Intl`. */
const MONDAY_UTC = Date.UTC(2026, 10, 23);

/** Localized weekday name of an ISO weekday (1 = Monday), first letter capitalized. */
export function weekdayName(weekday: number, locale: Locale, width: 'long' | 'short' = 'long') {
  const date = new Date(MONDAY_UTC + (weekday - 1) * 24 * 60 * 60 * 1000);
  const name = new Intl.DateTimeFormat(locale, { weekday: width, timeZone: 'UTC' }).format(date);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export interface OpeningHoursGroup {
  /** First and last ISO weekday of the group (equal for a single day). */
  from: number;
  to: number;
  /** `09:00–18:00` per interval; empty when closed. */
  hours: string[];
}

/**
 * Consecutive weekdays with the same hours are grouped (Mon–Fri 09:00–18:00).
 * Returns an empty list when the salon has no working day at all.
 */
export function groupOpeningHours({ days }: PublicOpeningHours): OpeningHoursGroup[] {
  if (days.every((d) => d.intervals.length === 0)) return [];
  const groups: OpeningHoursGroup[] = [];
  for (const day of days) {
    const hours = day.intervals.map((i) => `${i.start}–${i.end}`);
    const last = groups.at(-1);
    if (last && last.to === day.weekday - 1 && last.hours.join() === hours.join()) {
      last.to = day.weekday;
    } else {
      groups.push({ from: day.weekday, to: day.weekday, hours });
    }
  }
  return groups;
}

/** `Poniedziałek – Piątek`, or a single day name. */
export function groupLabel(group: OpeningHoursGroup, locale: Locale): string {
  return group.from === group.to
    ? weekdayName(group.from, locale)
    : `${weekdayName(group.from, locale)} – ${weekdayName(group.to, locale)}`;
}

const SCHEMA_DAYS = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
] as const;

/** schema.org `openingHoursSpecification`; `24:00` is published as `23:59`. */
export function openingHoursSpecification(hours: PublicOpeningHours) {
  return groupOpeningHours(hours)
    .filter((g) => g.hours.length > 0)
    .flatMap((g) => {
      const dayOfWeek = SCHEMA_DAYS.slice(g.from - 1, g.to).map((d) => `https://schema.org/${d}`);
      const day = hours.days.find((d) => d.weekday === g.from)!;
      return day.intervals.map((i) => ({
        '@type': 'OpeningHoursSpecification',
        dayOfWeek,
        opens: i.start,
        closes: i.end === '24:00' ? '23:59' : i.end,
      }));
    });
}
