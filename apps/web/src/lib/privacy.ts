import { createHash } from 'node:crypto';

import config from '@overlay';
import type { Locale, PublicSalon } from '@selfbook/contracts';

import { localized } from '@/landing/format';

/** Privacy policy shown to guests: the salon's own text, or the overlay template until it exists. */
export function privacyPolicyText(salon: PublicSalon, locale: Locale): string {
  return (
    localized(salon.privacyPolicy, locale) ||
    config.privacyTemplate[locale] ||
    Object.values(config.privacyTemplate).find(Boolean) ||
    ''
  );
}

/**
 * Version recorded with the guest's consent (spec §12): the first 12 hex characters of the
 * SHA-256 of the exact policy text shown. Editing the policy changes the version by itself.
 */
export function privacyPolicyVersion(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12);
}
