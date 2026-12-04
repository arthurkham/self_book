'use client';

import { type RecoveryCodesResponse, RecoveryCodesResponseSchema } from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { useLoginStep } from '@/components/admin/auth/use-login-step';
import { Button, Checkbox, Code, Inline, Notice, Stack, Text } from '@/components/admin/ui';
import { adminRequest } from '@/lib/admin-request';
import type { StepError } from '@/lib/login-stage';
import { isoDate, recoveryCodesFile } from '@/lib/recovery-file';

import styles from './setup.module.scss';

const FILE_NAME = 'selfbook-recovery-codes.txt';

/**
 * Recovery codes: generated on request, shown once (a reload loses them, so a new set replaces
 * the old one, and the screen says so before generating), copied or downloaded, marked as saved
 * and then confirmed by their `batchId`.
 */
export function RecoveryStep() {
  const t = useTranslations('admin.setup.recovery');
  const tError = useTranslations('admin.totp.errors');
  const { submit, fail } = useLoginStep();
  const [set, setSet] = useState<(RecoveryCodesResponse & { issuedOn: string }) | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<StepError | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);

  async function generate() {
    setPending(true);
    setError(null);
    setCopied(null);
    const result = await adminRequest('POST', '/api/auth/recovery-codes');
    if (result.ok) {
      const parsed = RecoveryCodesResponseSchema.safeParse(result.body);
      if (parsed.success) {
        setSet({ ...parsed.data, issuedOn: isoDate(new Date()) });
        setSaved(false);
      } else setError('unexpected');
    } else {
      setError(fail(result));
    }
    setPending(false);
  }

  async function confirm(batchId: string) {
    setPending(true);
    setError(null);
    const failure = await submit('/api/auth/recovery-codes/confirm', { batchId });
    if (!failure) return; // leaving for the panel: keep the buttons disabled
    const next = fail(failure);
    // The codes on screen no longer work: take them away.
    if (next === 'staleBatch') setSet(null);
    setError(next);
    setPending(false);
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  function download(codes: RecoveryCodesResponse & { issuedOn: string }) {
    const content = recoveryCodesFile(
      [
        t('file.title', { salon: codes.salonName }),
        t('file.email', { email: codes.email }),
        t('file.date', { date: codes.issuedOn }),
      ],
      codes.codes,
    );
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = FILE_NAME;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <Stack>
      <Text size="sm">{t('intro')}</Text>
      {set && (
        <>
          <Notice>{t('once')}</Notice>
          <ul className={styles.codes} aria-label={t('listLabel')}>
            {set.codes.map((code) => (
              <li key={code}>
                <Code>{code}</Code>
              </li>
            ))}
          </ul>
          <Inline>
            <Button onClick={() => void copy(`${set.codes.join('\n')}\n`)}>{t('copy')}</Button>
            <Button onClick={() => download(set)}>{t('download')}</Button>
          </Inline>
          {copied !== null && (
            <Text role="status" size="sm" tone={copied ? 'success' : 'danger'}>
              {copied ? t('copied') : t('copyFailed')}
            </Text>
          )}
        </>
      )}
      {error && (
        <Text role="alert" tone="danger" size="sm">
          {tError(error)}
        </Text>
      )}
      {set ? (
        <>
          <Checkbox
            label={t('saved')}
            checked={saved}
            onChange={(event) => setSaved(event.target.checked)}
          />
          <Button
            variant="primary"
            onClick={() => void confirm(set.batchId)}
            disabled={!saved || pending}
          >
            {t('confirm')}
          </Button>
          <Button variant="link" onClick={() => void generate()} disabled={pending}>
            {t('regenerate')}
          </Button>
        </>
      ) : (
        <>
          <Notice>{t('replaces')}</Notice>
          <Button variant="primary" onClick={() => void generate()} disabled={pending}>
            {t('generate')}
          </Button>
        </>
      )}
    </Stack>
  );
}
