import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { PageHeader, Stack } from '@/components/admin/ui';

import { SettingsTabs } from './settings-tabs';

/** Settings (ticket 15a): Salon profile · Working hours · Bookings · Security (ticket 18). */
export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations('admin.settings');
  return (
    <Stack gap="lg">
      <PageHeader title={t('title')} />
      <SettingsTabs />
      {children}
    </Stack>
  );
}
