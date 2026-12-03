import { getTranslations } from 'next-intl/server';

import { applyAdminLocale } from '@/lib/locale';

import { loadSalonSettings } from '../load';
import { SalonSettingsForm } from '../salon/salon-settings-form';

export async function generateMetadata() {
  const t = await getTranslations('admin.settings.tabs');
  return { title: t('booking') };
}

/** Settings › Bookings: languages, booking rules, notifications (ticket 15a). */
export default async function BookingSettingsPage() {
  await applyAdminLocale();
  return <SalonSettingsForm settings={await loadSalonSettings()} part="booking" />;
}
