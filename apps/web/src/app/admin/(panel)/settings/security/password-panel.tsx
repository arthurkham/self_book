'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { PASSWORD_MIN, PasswordProblemSchema, RecheckError } from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { useLoginStep } from '@/components/admin/auth/use-login-step';
import { Button, Field, Input, Panel, Stack, Text } from '@/components/admin/ui';
import { adminRequest } from '@/lib/admin-request';
import type { StepError } from '@/lib/login-stage';
import { PasswordChangeFormSchema } from '@/lib/new-password';

type FormError = Extract<StepError, 'tooManyAttempts' | 'unexpected'>;

/** The API's verdict on a field, or the local hint for a field left empty or malformed. */
const serverOr = (error: { type: string; message?: string }, local: string) =>
  error.type === 'server' && error.message ? error.message : local;

/**
 * Change of the password (ADR-0005): the current one is checked again, then the new one is set.
 * The other devices are logged out and this one carries on with a new session id (the API
 * replaces the cookie), so nothing is reloaded here.
 */
export function PasswordPanel() {
  const t = useTranslations('admin.security.password');
  const tRules = useTranslations('admin.setup.password');
  const tError = useTranslations('admin.totp.errors');
  const { fail } = useLoginStep();
  const [formError, setFormError] = useState<FormError | null>(null);
  const [saved, setSaved] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    reset,
    resetField,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(PasswordChangeFormSchema),
    defaultValues: { currentPassword: '', newPassword: '', repeat: '' },
  });

  const problem = (message: string | undefined) => {
    if (message === undefined) return undefined;
    const known = PasswordProblemSchema.safeParse(message);
    return known.success
      ? tRules(`errors.${known.data}`, { min: PASSWORD_MIN })
      : tRules('errors.invalid');
  };

  const onSubmit = handleSubmit(async ({ currentPassword, newPassword }) => {
    setFormError(null);
    setSaved(false);
    const result = await adminRequest('POST', '/api/auth/password/change', {
      currentPassword,
      newPassword,
    });
    if (result.ok) {
      reset();
      setSaved(true);
      return;
    }
    const wrongPassword = result.fields.some(
      (f) => f.path === 'currentPassword' && f.message === RecheckError.WrongPassword,
    );
    const rejected = result.fields.find((f) => f.path === 'newPassword');
    if (wrongPassword) {
      setError('currentPassword', { type: 'server', message: t('wrongPassword') });
      resetField('currentPassword', { keepError: true });
    }
    if (rejected) setError('newPassword', { type: 'server', message: rejected.message });
    if (wrongPassword || rejected) return;
    // A closed session (too many wrong checks) leads back to the login.
    const next = fail(result);
    if (next) setFormError(next === 'tooManyAttempts' ? next : 'unexpected');
  });

  return (
    <Panel title={t('title')}>
      <form onSubmit={onSubmit} noValidate>
        <Stack>
          <Text tone="muted" size="sm">
            {t('hint')}
          </Text>
          <Field
            label={t('currentPassword')}
            error={
              errors.currentPassword && serverOr(errors.currentPassword, t('passwordRequired'))
            }
          >
            <Input
              type="password"
              autoComplete="current-password"
              {...register('currentPassword')}
            />
          </Field>
          <Field
            label={t('newPassword')}
            hint={tRules('hint', { min: PASSWORD_MIN })}
            error={problem(errors.newPassword?.message)}
          >
            <Input type="password" autoComplete="new-password" {...register('newPassword')} />
          </Field>
          <Field label={t('repeat')} error={errors.repeat && tRules('errors.MISMATCH')}>
            <Input type="password" autoComplete="new-password" {...register('repeat')} />
          </Field>
          {formError && (
            <Text role="alert" tone="danger" size="sm">
              {tError(formError)}
            </Text>
          )}
          {saved && (
            <Text role="status" tone="success" size="sm">
              {t('saved')}
            </Text>
          )}
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? tRules('submitting') : t('submit')}
          </Button>
        </Stack>
      </form>
    </Panel>
  );
}
