import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { LogoutButton } from '@/components/admin/auth/logout-button';
import { TotpCodeForm } from '@/components/admin/auth/totp-code-form';
import { Card, Notice } from '@/components/admin/ui';
import { applyAdminLocale } from '@/lib/locale';
import { stagePath } from '@/lib/login-stage';
import { getSession } from '@/lib/session';

import styles from '../admin.module.scss';
import { LoginForm } from './login-form';

export const dynamic = 'force-dynamic';

/** Password, then the code from the app for a session waiting in `TOTP_VERIFY` (spec §2.3). */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ ended?: string }>;
}) {
  await applyAdminLocale();
  const session = await getSession();
  if (session && session.stage !== 'TOTP_VERIFY') redirect(stagePath(session.stage));
  const t = await getTranslations('admin.login');
  const tTotp = await getTranslations('admin.totp');
  const { ended } = await searchParams;

  return (
    <main className={styles.centeredPage}>
      <Card className={styles.centeredCard}>
        <h1 className={styles.title}>{session ? tTotp('title') : t('title')}</h1>
        {session ? (
          <>
            <TotpCodeForm endpoint="verify" />
            <LogoutButton />
          </>
        ) : (
          <>
            {ended && <Notice role="status">{t('ended')}</Notice>}
            <LoginForm />
          </>
        )}
      </Card>
    </main>
  );
}
