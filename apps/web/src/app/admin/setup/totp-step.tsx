'use client';

import { TotpSetupStartResponseSchema } from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';

import { TotpCodeForm } from '@/components/admin/auth/totp-code-form';
import { TotpDraft } from '@/components/admin/auth/totp-draft';
import { useLoginStep } from '@/components/admin/auth/use-login-step';
import { Button, Stack, Text } from '@/components/admin/ui';
import { adminRequest } from '@/lib/admin-request';
import type { StepError } from '@/lib/login-stage';

/**
 * Enrollment: the draft secret as a QR code and as a key to type, then the first code. Asking
 * for the draft again returns the same one.
 */
export function TotpStep() {
  const t = useTranslations('admin.setup.totp');
  const tError = useTranslations('admin.totp.errors');
  const { fail } = useLoginStep();
  const [otpauthUri, setOtpauthUri] = useState<string | null>(null);
  const [error, setError] = useState<StepError | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const result = await adminRequest('POST', '/api/auth/totp/setup/start');
    if (!result.ok) {
      setError(fail(result));
      return;
    }
    const parsed = TotpSetupStartResponseSchema.safeParse(result.body);
    if (parsed.success) setOtpauthUri(parsed.data.otpauthUri);
    else setError('unexpected');
  }, [fail]);

  useEffect(() => {
    void load();
  }, [load]);

  if (error) {
    return (
      <Stack>
        <Text role="alert" tone="danger" size="sm">
          {tError(error)}
        </Text>
        <Button onClick={() => void load()}>{t('retry')}</Button>
      </Stack>
    );
  }
  if (!otpauthUri) return <Text tone="muted">{t('loading')}</Text>;

  return (
    <Stack>
      <TotpDraft otpauthUri={otpauthUri} />
      <TotpCodeForm endpoint="setup" />
    </Stack>
  );
}
