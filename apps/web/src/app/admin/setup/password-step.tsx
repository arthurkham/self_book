'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { PASSWORD_MIN, PasswordProblemSchema } from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { useLoginStep } from '@/components/admin/auth/use-login-step';
import { Button, Field, Input, Stack, Text } from '@/components/admin/ui';
import type { StepError } from '@/lib/login-stage';
import { NewPasswordFormSchema } from '@/lib/new-password';

export function PasswordStep() {
  const t = useTranslations('admin.setup.password');
  const tError = useTranslations('admin.totp.errors');
  const { submit, fail } = useLoginStep();
  const [error, setError] = useState<StepError | null>(null);
  const {
    register,
    handleSubmit,
    setError: setFieldError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(NewPasswordFormSchema),
    defaultValues: { newPassword: '', repeat: '' },
  });

  const onSubmit = handleSubmit(async ({ newPassword }) => {
    setError(null);
    const failure = await submit('/api/auth/password', { newPassword });
    if (!failure) return;
    const rejected = failure.fields.find((f) => f.path === 'newPassword');
    if (rejected) setFieldError('newPassword', { message: rejected.message });
    else setError(fail(failure));
  });

  const problem = (message: string | undefined) => {
    if (message === undefined) return undefined;
    const known = PasswordProblemSchema.safeParse(message);
    return known.success ? t(`errors.${known.data}`, { min: PASSWORD_MIN }) : t('errors.invalid');
  };

  return (
    <form onSubmit={onSubmit} noValidate>
      <Stack>
        <Field
          label={t('newPassword')}
          hint={t('hint', { min: PASSWORD_MIN })}
          error={problem(errors.newPassword?.message)}
        >
          <Input type="password" autoComplete="new-password" {...register('newPassword')} />
        </Field>
        <Field label={t('repeat')} error={errors.repeat && t('errors.MISMATCH')}>
          <Input type="password" autoComplete="new-password" {...register('repeat')} />
        </Field>
        {error && (
          <Text role="alert" tone="danger" size="sm">
            {tError(error)}
          </Text>
        )}
        <Button type="submit" variant="primary" disabled={isSubmitting}>
          {isSubmitting ? t('submitting') : t('submit')}
        </Button>
      </Stack>
    </form>
  );
}
