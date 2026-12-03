import { type SalonSettings, SalonSettingsSchema } from '@selfbook/contracts';

import { adminLoad } from '@/lib/admin-load';

/** The whole salon settings document for the settings forms. */
export function loadSalonSettings(): Promise<SalonSettings> {
  return adminLoad('/api/admin/salon-settings', (b) => SalonSettingsSchema.parse(b));
}
