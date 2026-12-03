'use client';

import { TotpSetupStartResponseSchema } from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import QRCode from 'qrcode';
import { useCallback, useEffect, useState } from 'react';

import { TotpCodeForm } from '@/components/admin/auth/totp-code-form';
import { useLoginStep } from '@/components/admin/auth/use-login-step';
import { Button, Stack, Text } from '@/components/admin/ui';
import { adminRequest } from '@/lib/admin-request';
import type { StepError } from '@/lib/login-stage';
import { manualKey } from '@/lib/totp-key';

import styles from './setup.module.scss';

type Draft = { qr: string; key: string };

/**
 * Enrollment: the draft secret as a QR code (drawn here in the browser) and as a key to type,
 * then the first code. Asking for the draft again returns the same one.
 */
export function TotpStep() {
  const t = useTranslations('admin.setup.totp');
  const tError = useTranslations('admin.totp.errors');
  const { fail } = useLoginStep();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<StepError | null>(null);

  const load = useCallback(async () => {
    setError(null);
    const result = await adminRequest('POST', '/api/auth/totp/setup/start');
    if (!result.ok) {
      setError(fail(result));
      return;
    }
    try {
      const { otpauthUri } = TotpSetupStartResponseSchema.parse(result.body);
      const qr = await QRCode.toDataURL(otpauthUri, { margin: 2, width: 400 });
      setDraft({ qr, key: manualKey(otpauthUri) });
    } catch {
      setError('unexpected');
    }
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
  if (!draft) return <Text tone="muted">{t('loading')}</Text>;

  return (
    <Stack>
      <Text size="sm">{t('scan')}</Text>
      {/* A data URL made in the browser: nothing for an image optimizer to do. */}
      <img className={styles.qr} src={draft.qr} alt={t('qrAlt')} width={200} height={200} />
      <div>
        <Text size="sm" tone="muted">
          {t('manual')}
        </Text>
        <code className={styles.key} data-testid="totp-key">
          {draft.key}
        </code>
      </div>
      <TotpCodeForm endpoint="setup" />
    </Stack>
  );
}
