import { getRequestConfig } from 'next-intl/server';

import { FALLBACK_LOCALE, isLocale } from './config';

/**
 * No locale in the URL: the landing and the admin each have a language set in the salon
 * settings (spec §10). Their root layouts and pages pass it via `setRequestLocale`.
 */
export default getRequestConfig(async ({ requestLocale }) => {
  const requested = await requestLocale;
  const locale = isLocale(requested) ? requested : FALLBACK_LOCALE;
  return {
    locale,
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});
