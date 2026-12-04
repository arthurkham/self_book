'use client';

import {
  type RecoveryCodesRenewal,
  type RecoveryCodesResponse,
  RecoveryCodesResponseSchema,
  type RecoveryCodesStatusResponse,
} from '@selfbook/contracts';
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
 * and then confirmed by their `batchId`. A session opened with a code of a set that waits for
 * confirmation may confirm that set without seeing it again (ADR-0005). After a new
 * authenticator or a re-issue (`renewal`) the step stands alone and says why it is here.
 */
export function RecoveryStep({
  renewal,
  savedSet,
}: {
  renewal: RecoveryCodesRenewal | null;
  savedSet: RecoveryCodesStatusResponse['savedSet'];
}) {
  const t = useTranslations('admin.setup.recovery');
  const tError = useTranslations('admin.totp.errors');
  const { submit, fail } = useLoginStep();
  const [set, setSet] = useState<(RecoveryCodesResponse & { issuedOn: string }) | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<StepError | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  const [pending, setPending] = useState(false);
  const [staleSaved, setStaleSaved] = useState(false);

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

  /** Null when the set was confirmed (the page is leaving for the panel), else what went wrong. */
  async function confirm(batchId: string, saved = false): Promise<StepError | null> {
    setPending(true);
    setError(null);
    const failure = await submit('/api/auth/recovery-codes/confirm', { batchId, saved });
    if (!failure) return null; // leaving for the panel: keep the buttons disabled
    const next = fail(failure);
    // The codes on screen no longer work: take them away.
    if (next === 'staleBatch') setSet(null);
    setError(next);
    setPending(false);
    return next;
  }

  /**
   * The saved set. Only when the server says it is stale (used up or replaced meanwhile) is just
   * a new set offered: after a network error or a 5xx the action stays, because generating a set
   * would void the codes the person has saved.
   */
  async function confirmSaved(batchId: string) {
    if ((await confirm(batchId, true)) === 'staleBatch') setStaleSaved(true);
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
      {renewal && <Notice tone="neutral">{t(`renewal.${renewal}`)}</Notice>}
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
          {savedSet && !staleSaved && (
            <>
              <Text size="sm">{t('savedSet.intro', { count: savedSet.codesLeft })}</Text>
              <Button
                variant="primary"
                onClick={() => void confirmSaved(savedSet.batchId)}
                disabled={pending}
              >
                {t('savedSet.confirm')}
              </Button>
            </>
          )}
          <Notice>{t('replaces')}</Notice>
          <Button
            variant={savedSet && !staleSaved ? 'secondary' : 'primary'}
            onClick={() => void generate()}
            disabled={pending}
          >
            {t('generate')}
          </Button>
        </>
      )}
    </Stack>
  );
}
