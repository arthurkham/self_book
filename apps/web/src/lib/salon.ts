import { type PublicSalon, PublicSalonSchema } from '@selfbook/contracts';
import { cache } from 'react';

import { apiGet } from './api';
import { ttlCached } from './ttl-cache';

/** How long the landing may show stale data after a change in the admin (spec §9.3). */
export const LANDING_CACHE_TTL_MS = 10_000;

async function fetchPublicSalon(): Promise<PublicSalon> {
  const res = await apiGet('/api/salon/public');
  if (!res.ok) throw new Error(`Salon profile request failed with HTTP ${res.status}`);
  return PublicSalonSchema.parse(await res.json());
}

/** Salon profile for landing pages, cached in the web server for up to 10 seconds. */
export const getLandingSalon = cache(ttlCached(LANDING_CACHE_TTL_MS, fetchPublicSalon));

/** Always-fresh salon profile for admin pages (e.g. the admin language right after saving). */
export const getAdminSalon = cache(fetchPublicSalon);
