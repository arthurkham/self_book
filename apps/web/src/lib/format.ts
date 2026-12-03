import { INTL_LOCALE, type Locale } from '@selfbook/contracts';

export {
  formatDuration,
  formatMoney,
  formatServicePrice,
  type PriceLabels,
} from '@selfbook/contracts';

/** Name in the given locale, falling back to Polish (always present for services). */
export function serviceName(name: { pl: string; en: string }, locale: Locale): string {
  return name[locale] || name.pl;
}

/** Parses a price typed by a person (`120`, `120,5`, `120.50`) into minor units. */
export function parsePriceToMinor(input: string): number | null {
  const match = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
}

/** Minor units → editable text in the locale's decimal style (`12050` → `120,50` in PL). */
export function minorToPriceInput(minor: number, locale: Locale): string {
  const text = minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2);
  return locale === 'pl' ? text.replace('.', ',') : text;
}

/** A UTC instant shown in the salon timezone (never the visitor's own). */
export function formatInstant(
  iso: string,
  locale: Locale,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { ...options, timeZone }).format(
    new Date(iso),
  );
}

/** `wtorek, 1 grudnia 2026` / `Tuesday, 1 December 2026`. */
export const formatBookingDate = (iso: string, locale: Locale, timeZone: string) =>
  formatInstant(iso, locale, timeZone, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

/** `09:00`. */
export const formatBookingTime = (iso: string, locale: Locale, timeZone: string) =>
  formatInstant(iso, locale, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
