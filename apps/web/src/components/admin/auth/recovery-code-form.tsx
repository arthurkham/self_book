'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { RECOVERY_CODE_INPUT_MAX, RECOVERY_CODE_PATTERN } from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { Button, Field, Input, Stack, Text } from '@/components/admin/ui';
import type { StepError } from '@/lib/login-stage';

import { useLoginStep } from './use-login-step';

/**
 * Typed codes are checked for their shape here too, so a typo costs no attempt (the API accepts
 * any text and counts the wrong shape against the IP limit).
 */
const FormSchema = z
  .object({ code: z.string().trim().max(RECOVERY_CODE_INPUT_MAX) })
  .refine((v) => RECOVERY_CODE_PATTERN.test(v.code), { path: ['code'] });

/**
 * A recovery code instead of the code from the app (ADR-0005). Each code works once; the login
 * that uses one logs out every other device.
 */
export function RecoveryCodeForm() {
  const t = useTranslations('admin.recoveryLogin');
  const tError = useTranslations('admin.totp.errors');
  const { submit, fail } = useLoginStep();
  const [error, setError] = useState<StepError | null>(null);
  const {
    register,
    handleSubmit,
    resetField,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(FormSchema), defaultValues: { code: '' } });

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    const failure = await submit('/api/auth/recovery-codes/use', values);
    if (!failure) return;
    const next = fail(failure);
    if (next === 'invalidCode') resetField('code');
    setError(next);
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <Stack>
        <Field label={t('code')} hint={t('hint')} error={errors.code && t('format')}>
          <Input
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            autoFocus
            {...register('code')}
          />
        </Field>
        {error && (
          <Text role="alert" tone="danger" size="sm">
            {/* "Wrong or used code": the app's wording would talk about waiting for a new one. */}
            {error === 'invalidCode' ? t('invalid') : tError(error)}
          </Text>
        )}
        <Button type="submit" variant="primary" disabled={isSubmitting}>
          {isSubmitting ? t('submitting') : t('submit')}
        </Button>
      </Stack>
    </form>
  );
}
