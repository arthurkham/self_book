import {
  formatPhoneInternational,
  type Locale,
  type PublicSalon,
  type SalonAddress,
} from '@selfbook/contracts';

/** Description in the given locale, falling back to any other filled-in translation. */
export function localized(text: Record<Locale, string>, locale: Locale): string {
  return text[locale] || Object.values(text).find(Boolean) || '';
}

export function addressLines(a: SalonAddress): string[] {
  return [a.street, [a.postalCode, a.city].filter(Boolean).join(' ')].filter(Boolean);
}

/** The salon's own map link, or a map search for its address. */
export function mapUrl(salon: PublicSalon): string | null {
  if (salon.links.map) return salon.links.map;
  const query = [...addressLines(salon.address), salon.name].join(', ');
  if (!salon.address.street && !salon.address.city) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/** `+48500600700` → `+48 500 600 700`. */
export const displayPhone = formatPhoneInternational;
