'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { RecoveryCodeForm } from '@/components/admin/auth/recovery-code-form';
import { TotpCodeForm } from '@/components/admin/auth/totp-code-form';
import { Button, Stack, Text } from '@/components/admin/ui';

/** The second step of a login: the code from the app, or a recovery code instead. */
export function SecondFactor() {
  const t = useTranslations('admin.recoveryLogin');
  const [recovery, setRecovery] = useState(false);

  return (
    <Stack>
      {recovery && <Text size="sm">{t('intro')}</Text>}
      {recovery ? <RecoveryCodeForm /> : <TotpCodeForm endpoint="verify" />}
      <Button variant="link" onClick={() => setRecovery(!recovery)}>
        {recovery ? t('useApp') : t('useCode')}
      </Button>
    </Stack>
  );
}
