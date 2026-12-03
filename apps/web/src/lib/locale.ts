import { setRequestLocale } from 'next-intl/server';

import { FALLBACK_LOCALE, type Locale } from '@/i18n/config';

import { getAdminSalon, getLandingSalon } from './salon';

/** Landing language from the salon settings; sets it for next-intl in this render. */
export async function applyLandingLocale(): Promise<Locale> {
  const locale = (await getLandingSalon()).landingLanguage;
  setRequestLocale(locale);
  return locale;
}

/**
 * Admin language from the salon settings; sets it for next-intl in this render.
 * Falls back to the default if the API is unreachable, so the error page can still render.
 */
export async function applyAdminLocale(): Promise<Locale> {
  let locale: Locale = FALLBACK_LOCALE;
  try {
    locale = (await getAdminSalon()).adminLanguage;
  } catch {
    // The page itself reports the outage.
  }
  setRequestLocale(locale);
  return locale;
}
