import { type PublicOpeningHours, PublicOpeningHoursSchema } from '@selfbook/contracts';
import { cache } from 'react';

import { apiGet } from './api';
import { LANDING_CACHE_TTL_MS } from './salon';
import { ttlCached } from './ttl-cache';

async function fetchOpeningHours(): Promise<PublicOpeningHours> {
  const res = await apiGet('/api/schedule/public');
  if (!res.ok) throw new Error(`Opening hours request failed with HTTP ${res.status}`);
  return PublicOpeningHoursSchema.parse(await res.json());
}

/** Opening hours shown on the landing, cached like the salon profile. */
export const getLandingOpeningHours = cache(ttlCached(LANDING_CACHE_TTL_MS, fetchOpeningHours));
