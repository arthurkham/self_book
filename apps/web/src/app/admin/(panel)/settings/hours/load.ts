import {
  type DaysOff,
  DaysOffSchema,
  type WorkingHours,
  WorkingHoursSchema,
} from '@selfbook/contracts';

import { adminLoad } from '@/lib/admin-load';
import { getAdminSalon } from '@/lib/salon';

/** Data for Settings › Working hours: the week, upcoming days off and the salon timezone. */
export async function loadSchedule(): Promise<{
  workingHours: WorkingHours;
  daysOff: DaysOff;
  timezone: string;
}> {
  const [workingHours, daysOff, salon] = await Promise.all([
    adminLoad('/api/admin/schedule/working-hours', (b) => WorkingHoursSchema.parse(b)),
    adminLoad('/api/admin/schedule/days-off', (b) => DaysOffSchema.parse(b)),
    getAdminSalon(),
  ]);
  return { workingHours, daysOff, timezone: salon.timezone };
}
