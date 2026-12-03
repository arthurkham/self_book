import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { applyAdminLocale } from '@/lib/locale';
import { getAdminSalon } from '@/lib/salon';
import { getCurrentUser } from '@/lib/session';

import { AccountMenu } from './account-menu';
import { AdminNav } from './admin-nav';
import { MobileMenu } from './mobile-menu';
import { NewBookingsBadge } from './new-bookings-badge';
import { SalonBrand } from './salon-brand';
import styles from './shell.module.scss';

export const dynamic = 'force-dynamic';

/** Every admin page except login: requires a valid session (checked against the API). */
export default async function AdminPanelLayout({ children }: { children: ReactNode }) {
  const locale = await applyAdminLocale();
  const user = await getCurrentUser();
  if (!user) redirect('/admin/login');
  const salon = await getAdminSalon();
  const t = await getTranslations('admin.shell');
  const salonName = salon.name || t('title');

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <MobileMenu salonName={salonName} email={user.email} />
        <SalonBrand name={salonName} />
        <div className={styles.headerActions}>
          <NewBookingsBadge locale={locale} timezone={salon.timezone} />
          <div className={styles.desktopOnly}>
            <AccountMenu email={user.email} />
          </div>
        </div>
      </header>
      <AdminNav />
      <main className={styles.main}>{children}</main>
    </div>
  );
}
