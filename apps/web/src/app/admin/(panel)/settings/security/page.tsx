import { getTranslations } from 'next-intl/server';

import { applyAdminLocale } from '@/lib/locale';

import { SessionsPanel } from './sessions-panel';

export async function generateMetadata() {
  const t = await getTranslations('admin.settings.tabs');
  return { title: t('security') };
}

/** Settings › Security (ticket 18). */
export default async function SecuritySettingsPage() {
  await applyAdminLocale();
  return <SessionsPanel />;
}
