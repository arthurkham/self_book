import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { LogoutButton } from '@/components/admin/auth/logout-button';
import { Card, Text } from '@/components/admin/ui';
import { applyAdminLocale } from '@/lib/locale';
import { LOGIN_PATH, stagePath } from '@/lib/login-stage';
import { getSession } from '@/lib/session';

import styles from '../admin.module.scss';
import { PasswordStep } from './password-step';
import { RecoveryStep } from './recovery-step';
import { TotpStep } from './totp-step';

export const dynamic = 'force-dynamic';

const STEPS = {
  PASSWORD_CHANGE: { number: 1, title: 'password.title', Step: PasswordStep },
  TOTP_SETUP: { number: 2, title: 'totp.title', Step: TotpStep },
  RECOVERY_CODES: { number: 3, title: 'recovery.title', Step: RecoveryStep },
} as const;

/** First-login wizard (spec §2.2): the session's stage decides which of the three steps shows. */
export default async function SetupPage() {
  await applyAdminLocale();
  const session = await getSession();
  if (!session) redirect(LOGIN_PATH);
  if (session.stage === 'FULL' || session.stage === 'TOTP_VERIFY') {
    redirect(stagePath(session.stage));
  }
  const { number, title, Step } = STEPS[session.stage];
  const t = await getTranslations('admin.setup');

  return (
    <main className={styles.centeredPage}>
      <Card className={styles.centeredCard}>
        <div>
          <Text tone="muted" size="sm">
            {t('progress', { step: number, total: Object.keys(STEPS).length })}
          </Text>
          <h1 className={styles.title}>{t(title)}</h1>
        </div>
        <Step />
        <LogoutButton />
      </Card>
    </main>
  );
}
