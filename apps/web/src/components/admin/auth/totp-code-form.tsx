'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { TotpCodeRequestSchema } from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { Button, Field, Input, Stack, Text } from '@/components/admin/ui';
import type { StepError } from '@/lib/login-stage';

import { useLoginStep } from './use-login-step';

const PATHS = {
  /** Login, stage `TOTP_VERIFY`. */
  verify: '/api/auth/totp/verify',
  /** First-login enrollment, stage `TOTP_SETUP`. */
  setup: '/api/auth/totp/setup',
  /** The first code of a new authenticator (Settings › Security). */
  replace: '/api/auth/totp/replace',
  /** A code of the current authenticator before new recovery codes (Settings › Security). */
  reissue: '/api/auth/recovery-codes/reissue',
} as const;

/**
 * The 6-digit code from the authenticator app. Every endpoint answers the next stage, and the
 * form moves to its screen.
 */
export function TotpCodeForm({
  endpoint,
  submitLabel,
}: {
  endpoint: keyof typeof PATHS;
  submitLabel?: string;
}) {
  const t = useTranslations('admin.totp');
  const { submit, fail } = useLoginStep();
  const [error, setError] = useState<StepError | null>(null);
  const {
    register,
    handleSubmit,
    resetField,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(TotpCodeRequestSchema), defaultValues: { code: '' } });

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    const failure = await submit(PATHS[endpoint], values);
    if (!failure) return;
    const next = fail(failure);
    if (next === 'invalidCode') resetField('code');
    setError(next);
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <Stack>
        <Field label={t('code')} hint={t('codeHint')} error={errors.code && t('codeFormat')}>
          <Input
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            {...register('code', {
              // Apps show "123 456"; the spaces are not part of the code.
              setValueAs: (v: string) => v.replace(/\s/g, ''),
            })}
          />
        </Field>
        {error && (
          <Text role="alert" tone="danger" size="sm">
            {t(`errors.${error}`)}
          </Text>
        )}
        <Button type="submit" variant="primary" disabled={isSubmitting}>
          {isSubmitting ? t('submitting') : (submitLabel ?? t('submit'))}
        </Button>
      </Stack>
    </form>
  );
}
