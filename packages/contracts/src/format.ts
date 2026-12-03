import type { PriceType } from './catalog.js';
import type { Locale } from './salon.js';

// Display formatting shared by the web app and the API (emails).

/** BCP 47 locale used with `Intl` for each app locale. */
export const INTL_LOCALE: Record<Locale, string> = { pl: 'pl-PL', en: 'en-GB' };

/** `12000, 'PLN', 'pl'` → `120 zł`; `12050` → `120,50 zł`. */
export function formatMoney(minor: number, currency: string, locale: Locale): string {
  const whole = minor % 100 === 0;
  return new Intl.NumberFormat(INTL_LOCALE[locale], {
    style: 'currency',
    currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

/** `90` → `1 h 30 min`, `45` → `45 min`. */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h > 0 && `${h} h`, (m > 0 || h === 0) && `${m} min`].filter(Boolean).join(' ');
}

/** Messages needed to render a price, so the helper works with any translator. */
export interface PriceLabels {
  from: (price: string) => string;
  onRequest: string;
}

export function formatServicePrice(
  service: { priceType: PriceType; priceMinor: number | null },
  currency: string,
  locale: Locale,
  labels: PriceLabels,
): string {
  if (service.priceType === 'ON_REQUEST' || service.priceMinor === null) return labels.onRequest;
  const price = formatMoney(service.priceMinor, currency, locale);
  return service.priceType === 'FROM' ? labels.from(price) : price;
}
