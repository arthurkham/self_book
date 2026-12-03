import { getTranslations } from 'next-intl/server';

import { Stack } from '@/components/admin/ui';
import { applyAdminLocale } from '@/lib/locale';

import { DaysOffPanel } from './days-off-panel';
import { loadSchedule } from './load';
import { WorkingHoursForm } from './working-hours-form';

export async function generateMetadata() {
  const t = await getTranslations('admin.settings.tabs');
  return { title: t('hours') };
}

/** Settings › Working hours: the week and days off (ticket 15a). */
export default async function WorkingHoursPage() {
  const locale = await applyAdminLocale();
  const { workingHours, daysOff, timezone } = await loadSchedule();
  return (
    <Stack gap="lg">
      <WorkingHoursForm initial={workingHours} timezone={timezone} locale={locale} />
      <DaysOffPanel initial={daysOff} timezone={timezone} locale={locale} />
    </Stack>
  );
}
