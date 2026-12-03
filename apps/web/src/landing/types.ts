import type { Locale, PublicSalon } from '@selfbook/contracts';
import type { StaticImageData } from 'next/image';

/** Blocks available in the core block library. Each ticket that adds landing content adds one. */
export const BLOCK_IDS = ['hero', 'about', 'services', 'contact'] as const;
export type BlockId = (typeof BLOCK_IDS)[number];

/**
 * Contract of a client overlay's `landing.config.ts` (spec §13). The overlay picks and orders
 * blocks and supplies brand assets; its `theme.css` defines the CSS tokens. Core code is never
 * edited per client.
 */
export interface LandingConfig {
  /** Blocks shown on the landing page, top to bottom. */
  blocks: readonly BlockId[];
  logo: StaticImageData;
  /** Alt text of the logo when the salon name is not enough. Defaults to the salon name. */
  logoAlt?: string;
  hero: { image: StaticImageData };
  /** Used on /privacy while the salon has not entered its own policy text. */
  privacyTemplate: Partial<Record<Locale, string>>;
}

export interface BlockProps {
  salon: PublicSalon;
  locale: Locale;
  config: LandingConfig;
}
