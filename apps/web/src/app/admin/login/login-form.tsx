'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { AuthErrorCode, LoginRequestSchema } from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { useLoginStep } from '@/components/admin/auth/use-login-step';
import { Button, Field, Input, Stack, Text } from '@/components/admin/ui';

type FormError = 'invalidCredentials' | 'tooManyAttempts' | 'unexpected';

export function LoginForm() {
  const t = useTranslations('admin.login');
  const { submit } = useLoginStep();
  const [formError, setFormError] = useState<FormError | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(LoginRequestSchema), mode: 'onSubmit' });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const failure = await submit('/api/auth/login', values);
    if (!failure) return;
    if (failure.code === AuthErrorCode.InvalidCredentials) setFormError('invalidCredentials');
    else if (failure.status === 429) setFormError('tooManyAttempts');
    else setFormError('unexpected');
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <Stack>
        <Field label={t('email')} error={errors.email && t('errors.emailInvalid')}>
          <Input type="email" autoComplete="username" inputMode="email" {...register('email')} />
        </Field>

        <Field label={t('password')} error={errors.password && t('errors.passwordRequired')}>
          <Input type="password" autoComplete="current-password" {...register('password')} />
        </Field>

        {formError && (
          <Text role="alert" tone="danger" size="sm">
            {t(`errors.${formError}`)}
          </Text>
        )}

        <Button type="submit" variant="primary" disabled={isSubmitting}>
          {isSubmitting ? t('submitting') : t('submit')}
        </Button>
      </Stack>
    </form>
  );
}
