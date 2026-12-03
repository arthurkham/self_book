import { WorkingHoursSchema } from '@selfbook/contracts';
import { getTranslations } from 'next-intl/server';

import { visibleHours } from '@/components/admin/calendar/dates';
import { adminLoad } from '@/lib/admin-load';
import { applyAdminLocale } from '@/lib/locale';
import { getAdminSalon } from '@/lib/salon';

import { loadAdminCatalog } from '../services/load';
import { CalendarScreen } from './calendar-screen';

export async function generateMetadata() {
  const t = await getTranslations('admin.calendar');
  return { title: t('title') };
}

/** Admin calendar (spec §9.1): the home screen of the panel. */
export default async function CalendarPage() {
  const locale = await applyAdminLocale();
  const [salon, workingHours, { catalog }] = await Promise.all([
    getAdminSalon(),
    adminLoad('/api/admin/schedule/working-hours', (b) => WorkingHoursSchema.parse(b)),
    loadAdminCatalog(),
  ]);
  // Manual booking (ticket 14): every non-archived service, hidden ones included.
  const services = catalog.services
    .filter((s) => s.archivedAt === null)
    .map(({ id, name, durationMin, bufferAfterMin, isActive }) => ({
      id,
      name,
      durationMin,
      bufferAfterMin,
      isActive,
    }));
  const { slotMinTime, slotMaxTime } = visibleHours(workingHours.days);
  return (
    <CalendarScreen
      locale={locale}
      timezone={salon.timezone}
      currency={salon.currency}
      slotMinTime={slotMinTime}
      slotMaxTime={slotMaxTime}
      workingDays={workingHours.days}
      services={services}
    />
  );
}
