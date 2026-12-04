import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { applyAdminLocale } from '@/lib/locale';
import { LOGIN_PATH, stagePath } from '@/lib/login-stage';
import { getAdminSalon } from '@/lib/salon';
import { getSession } from '@/lib/session';

import { AccountMenu } from './account-menu';
import { AdminNav } from './admin-nav';
import { MobileMenu } from './mobile-menu';
import { NewBookingsBadge } from './new-bookings-badge';
import { RecoveryLoginBanner } from './recovery-login-banner';
import { SalonBrand } from './salon-brand';
import styles from './shell.module.scss';

export const dynamic = 'force-dynamic';

/** Every admin page except login and setup: requires a `FULL` session (checked against the API). */
export default async function AdminPanelLayout({ children }: { children: ReactNode }) {
  const locale = await applyAdminLocale();
  const session = await getSession();
  if (!session) redirect(LOGIN_PATH);
  if (session.stage !== 'FULL') redirect(stagePath(session.stage));
  const salon = await getAdminSalon();
  const t = await getTranslations('admin.shell');
  const salonName = salon.name || t('title');

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <MobileMenu salonName={salonName} email={session.email} />
        <SalonBrand name={salonName} />
        <div className={styles.headerActions}>
          <NewBookingsBadge locale={locale} timezone={salon.timezone} />
          <div className={styles.desktopOnly}>
            <AccountMenu email={session.email} />
          </div>
        </div>
      </header>
      <AdminNav />
      <main className={styles.main}>
        {session.loginMethod === 'RECOVERY_CODE' && (
          <div className={styles.banner}>
            <RecoveryLoginBanner codesLeft={session.recoveryCodesLeft} />
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
