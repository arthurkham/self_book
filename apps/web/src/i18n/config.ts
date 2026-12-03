import { type Locale, LOCALES } from '@selfbook/contracts';

export { type Locale, LOCALES };

/** Used only if a locale cannot be determined (e.g. the API is unreachable on the login page). */
export const FALLBACK_LOCALE: Locale = 'pl';

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value);
}
