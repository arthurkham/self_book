import { type PublicCatalog, PublicCatalogSchema } from '@selfbook/contracts';
import { cache } from 'react';

import { apiGet } from './api';
import { LANDING_CACHE_TTL_MS } from './salon';
import { ttlCached } from './ttl-cache';

async function fetchPublicCatalog(): Promise<PublicCatalog> {
  const res = await apiGet('/api/catalog/public');
  if (!res.ok) throw new Error(`Catalog request failed with HTTP ${res.status}`);
  return PublicCatalogSchema.parse(await res.json());
}

/** Services shown on the landing, cached like the salon profile. */
export const getLandingCatalog = cache(ttlCached(LANDING_CACHE_TTL_MS, fetchPublicCatalog));
