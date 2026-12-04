'use client';

import type { LoginMethod } from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { TotpCodeForm } from '@/components/admin/auth/totp-code-form';
import { Button, ButtonLink, Inline, Panel, Stack, Text } from '@/components/admin/ui';
import { REPLACE_AUTHENTICATOR_PATH } from '@/lib/login-stage';

/** The authenticator app: replacing it (ADR-0005). */
export function AuthenticatorPanel() {
  const t = useTranslations('admin.security.authenticator');
  return (
    <Panel title={t('panelTitle')}>
      <Text tone="muted" size="sm">
        {t('hint')}
      </Text>
      <Inline>
        <ButtonLink href={REPLACE_AUTHENTICATOR_PATH}>{t('replace')}</ButtonLink>
      </Inline>
    </Panel>
  );
}

/**
 * Recovery codes: how many are left, and a new set after a code of the current app. A session
 * opened with a recovery code is pointed to a new authenticator, which brings new codes too.
 */
export function RecoveryCodesPanel({
  codesLeft,
  loginMethod,
}: {
  codesLeft: number | null;
  loginMethod: LoginMethod;
}) {
  const t = useTranslations('admin.security.recoveryCodes');
  const [asking, setAsking] = useState(false);

  return (
    <Panel title={t('title')}>
      <Text size="sm">{codesLeft === null ? t('none') : t('left', { count: codesLeft })}</Text>
      <Text tone="muted" size="sm">
        {loginMethod === 'RECOVERY_CODE' ? t('hintNoApp') : t('hint')}
      </Text>
      {asking ? (
        <Stack>
          <TotpCodeForm endpoint="reissue" submitLabel={t('continue')} />
          <Button variant="link" onClick={() => setAsking(false)}>
            {t('cancel')}
          </Button>
        </Stack>
      ) : (
        <Inline>
          <Button onClick={() => setAsking(true)}>{t('reissue')}</Button>
        </Inline>
      )}
    </Panel>
  );
}
