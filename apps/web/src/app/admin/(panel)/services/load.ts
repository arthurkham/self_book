import { type AdminCatalog, AdminCatalogSchema } from '@selfbook/contracts';

import { adminLoad } from '@/lib/admin-load';
import { getAdminSalon } from '@/lib/salon';

/** Data for the services screens: the whole catalog plus the salon currency. */
export async function loadAdminCatalog(): Promise<{ catalog: AdminCatalog; currency: string }> {
  const [catalog, salon] = await Promise.all([
    adminLoad('/api/admin/catalog', (b) => AdminCatalogSchema.parse(b)),
    getAdminSalon(),
  ]);
  return { catalog, currency: salon.currency };
}
