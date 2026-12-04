import { getTranslations } from 'next-intl/server';

import { ButtonLink, Notice, Stack, Text } from '@/components/admin/ui';
import { REPLACE_AUTHENTICATOR_PATH } from '@/lib/login-stage';

/**
 * Shown on every panel page of a session opened with a recovery code, until the authenticator is
 * replaced (ADR-0005): how many codes are left and the way to a new authenticator.
 */
export async function RecoveryLoginBanner({ codesLeft }: { codesLeft: number | null }) {
  const t = await getTranslations('admin.recoveryLogin.banner');
  return (
    <Notice role="status">
      <Stack gap="sm">
        <Text size="sm">
          {t('text')} {t('left', { count: codesLeft ?? 0 })}
        </Text>
        <div>
          <ButtonLink variant="link" href={REPLACE_AUTHENTICATOR_PATH}>
            {t('replace')}
          </ButtonLink>
        </div>
      </Stack>
    </Notice>
  );
}
