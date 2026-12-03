import type { PublicOpeningHours, PublicSalon } from '@selfbook/contracts';

import { openingHoursSpecification } from '@/lib/opening-hours';

import { localized } from './format';

/**
 * schema.org `BeautySalon` (spec §11), including opening hours from the working hours.
 * Empty fields are left out rather than published as empty strings.
 */
export function beautySalonJsonLd(
  salon: PublicSalon,
  openingHours: PublicOpeningHours,
  origin: string,
  logoUrl: string,
) {
  const { address, links } = salon;
  const hoursSpec = openingHoursSpecification(openingHours);
  const sameAs = [links.instagram, links.facebook, links.tiktok, links.website].filter(Boolean);
  const hasAddress = address.street || address.city;
  return {
    '@context': 'https://schema.org',
    '@type': 'BeautySalon',
    name: salon.name,
    url: origin,
    logo: logoUrl,
    image: logoUrl,
    ...(localized(salon.description, salon.landingLanguage) && {
      description: localized(salon.description, salon.landingLanguage),
    }),
    ...(salon.phone && { telephone: salon.phone }),
    ...(salon.email && { email: salon.email }),
    ...(hasAddress && {
      address: {
        '@type': 'PostalAddress',
        streetAddress: address.street || undefined,
        postalCode: address.postalCode || undefined,
        addressLocality: address.city || undefined,
        addressCountry: address.country,
      },
    }),
    ...(links.map && { hasMap: links.map }),
    ...(sameAs.length > 0 && { sameAs }),
    ...(hoursSpec.length > 0 && { openingHoursSpecification: hoursSpec }),
    currenciesAccepted: salon.currency,
  };
}

/** Serializes JSON-LD for a `<script>` tag; `<` is escaped so content cannot close the tag. */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}
