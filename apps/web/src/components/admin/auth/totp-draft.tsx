'use client';

import { useTranslations } from 'next-intl';
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';

import { Code, Stack, Text } from '@/components/admin/ui';
import { manualKey } from '@/lib/totp-key';

import styles from './totp-draft.module.scss';

/**
 * A draft TOTP secret to add to an authenticator app: as a QR code (drawn here in the browser,
 * the secret never leaves it) and as a key to type.
 */
export function TotpDraft({ otpauthUri }: { otpauthUri: string }) {
  const t = useTranslations('admin.setup.totp');
  const [qr, setQr] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    QRCode.toDataURL(otpauthUri, { margin: 2, width: 400 })
      .then((url) => current && setQr(url))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [otpauthUri]);

  return (
    <Stack>
      <Text size="sm">{t('scan')}</Text>
      {/* A data URL made in the browser: nothing for an image optimizer to do. */}
      {qr && <img className={styles.qr} src={qr} alt={t('qrAlt')} width={200} height={200} />}
      <div>
        <Text size="sm" tone="muted">
          {failed ? t('qrFailed') : t('manual')}
        </Text>
        <Code block data-testid="totp-key">
          {manualKey(otpauthUri)}
        </Code>
      </div>
    </Stack>
  );
}
