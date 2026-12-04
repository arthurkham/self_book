import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { LogoutButton } from '@/components/admin/auth/logout-button';
import { Card, Text } from '@/components/admin/ui';
import { applyAdminLocale } from '@/lib/locale';
import { LOGIN_PATH, stagePath } from '@/lib/login-stage';
import { getRecoveryCodesStatus, getSession } from '@/lib/session';

import styles from '../admin.module.scss';
import { PasswordStep } from './password-step';
import { RecoveryStep } from './recovery-step';
import { TotpStep } from './totp-step';

export const dynamic = 'force-dynamic';

/** Password, authenticator, recovery codes. */
const TOTAL_STEPS = 3;

const STEPS = {
  PASSWORD_CHANGE: { number: 1, title: 'password.title', Step: PasswordStep },
  TOTP_SETUP: { number: 2, title: 'totp.title', Step: TotpStep },
} as const;

/**
 * First-login wizard (spec §2.2): the session's stage decides which of the three steps shows.
 * Its last step also ends a new authenticator or a re-issue of the recovery codes (ADR-0005):
 * then it stands alone, with its own title.
 */
export default async function SetupPage() {
  await applyAdminLocale();
  const session = await getSession();
  if (!session) redirect(LOGIN_PATH);
  if (session.stage === 'FULL' || session.stage === 'TOTP_VERIFY') {
    redirect(stagePath(session.stage));
  }
  const t = await getTranslations('admin.setup');

  if (session.stage === 'RECOVERY_CODES') {
    const status = await getRecoveryCodesStatus();
    if (!status) redirect(LOGIN_PATH);
    return (
      <SetupCard
        progress={status.renewal ? null : t('progress', { step: TOTAL_STEPS, total: TOTAL_STEPS })}
        title={status.renewal ? t('recovery.renewalTitle') : t('recovery.title')}
      >
        <RecoveryStep renewal={status.renewal} savedSet={status.savedSet} />
      </SetupCard>
    );
  }

  const { number, title, Step } = STEPS[session.stage];
  return (
    <SetupCard progress={t('progress', { step: number, total: TOTAL_STEPS })} title={t(title)}>
      <Step />
    </SetupCard>
  );
}

function SetupCard({
  progress,
  title,
  children,
}: {
  progress: string | null;
  title: string;
  children: ReactNode;
}) {
  return (
    <main className={styles.centeredPage}>
      <Card className={styles.centeredCard}>
        <div>
          {progress && (
            <Text tone="muted" size="sm">
              {progress}
            </Text>
          )}
          <h1 className={styles.title}>{title}</h1>
        </div>
        {children}
        <LogoutButton />
      </Card>
    </main>
  );
}
