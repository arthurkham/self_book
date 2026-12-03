import { getTranslations } from 'next-intl/server';

import { applyAdminLocale } from '@/lib/locale';

import { loadSalonSettings } from '../load';
import { SalonSettingsForm } from './salon-settings-form';

export async function generateMetadata() {
  const t = await getTranslations('admin.settings.tabs');
  return { title: t('salon') };
}

/** Settings › Salon profile: what the landing shows (ticket 15a). */
export default async function SalonSettingsPage() {
  await applyAdminLocale();
  return <SalonSettingsForm settings={await loadSalonSettings()} part="profile" />;
}
