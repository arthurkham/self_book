'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  RecheckError,
  TotpReplaceStartRequestSchema,
  TotpSetupStartResponseSchema,
} from '@selfbook/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import { TotpCodeForm } from '@/components/admin/auth/totp-code-form';
import { TotpDraft } from '@/components/admin/auth/totp-draft';
import { useLoginStep } from '@/components/admin/auth/use-login-step';
import { Button, ButtonLink, Field, Input, Panel, Stack, Text } from '@/components/admin/ui';
import { adminRequest } from '@/lib/admin-request';

const SECURITY_PATH = '/admin/settings/security';

type FormError = 'tooManyAttempts' | 'unexpected';

/** The API's verdict on a field, or the local hint for a field left empty or malformed. */
const serverOr = (error: { type: string; message?: string }, local: string) =>
  error.type === 'server' && error.message ? error.message : local;

/**
 * Replacing the authenticator: the checks (password, plus a code of the current app when
 * `needsCode`), then the new app's QR code and its first code. The old app keeps working until
 * that code is accepted; the recovery codes step follows, since the old codes stop working.
 */
export function ReplaceAuthenticator({ needsCode }: { needsCode: boolean }) {
  const t = useTranslations('admin.security.authenticator');
  const [otpauthUri, setOtpauthUri] = useState<string | null>(null);

  return (
    <Panel title={t('title')}>
      {otpauthUri ? (
        <Stack>
          <Text size="sm">{t('newApp')}</Text>
          <TotpDraft otpauthUri={otpauthUri} />
          <TotpCodeForm endpoint="replace" submitLabel={t('activate')} />
          <Button variant="link" onClick={() => setOtpauthUri(null)}>
            {t('startAgain')}
          </Button>
        </Stack>
      ) : (
        <ChecksForm needsCode={needsCode} onPassed={setOtpauthUri} />
      )}
    </Panel>
  );
}

function ChecksForm({
  needsCode,
  onPassed,
}: {
  needsCode: boolean;
  onPassed: (otpauthUri: string) => void;
}) {
  const t = useTranslations('admin.security.authenticator');
  const tTotp = useTranslations('admin.totp');
  const { fail } = useLoginStep();
  const [formError, setFormError] = useState<FormError | null>(null);
  const schema = needsCode
    ? TotpReplaceStartRequestSchema.extend({
        code: z
          .string()
          .trim()
          .regex(/^\d{6}$/),
      })
    : TotpReplaceStartRequestSchema;
  const {
    register,
    handleSubmit,
    setError,
    resetField,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { currentPassword: '', code: needsCode ? '' : undefined },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const result = await adminRequest('POST', '/api/auth/totp/replace/start', values);
    if (result.ok) {
      const parsed = TotpSetupStartResponseSchema.safeParse(result.body);
      if (parsed.success) onPassed(parsed.data.otpauthUri);
      else setFormError('unexpected');
      return;
    }
    const wrong = new Set(result.fields.map((f) => f.message));
    if (wrong.has(RecheckError.WrongPassword)) {
      setError('currentPassword', { type: 'server', message: t('wrongPassword') });
      resetField('currentPassword', { keepError: true });
    }
    if (wrong.has(RecheckError.WrongCode) || wrong.has(RecheckError.CodeRequired)) {
      setError('code', { type: 'server', message: tTotp('errors.invalidCode') });
      resetField('code', { keepError: true });
    }
    if (wrong.size > 0) return;
    // A closed session (too many wrong checks) leads back to the login.
    const next = fail(result);
    if (next) setFormError(next === 'tooManyAttempts' ? next : 'unexpected');
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <Stack>
        <Text size="sm">{needsCode ? t('introWithCode') : t('introRecovery')}</Text>
        <Field
          label={t('currentPassword')}
          error={errors.currentPassword && serverOr(errors.currentPassword, t('passwordRequired'))}
        >
          <Input type="password" autoComplete="current-password" {...register('currentPassword')} />
        </Field>
        {needsCode && (
          <Field
            label={t('currentCode')}
            hint={tTotp('codeHint')}
            error={errors.code && serverOr(errors.code, tTotp('codeFormat'))}
          >
            <Input
              inputMode="numeric"
              autoComplete="one-time-code"
              {...register('code', { setValueAs: (v: string) => v.replace(/\s/g, '') })}
            />
          </Field>
        )}
        {formError && (
          <Text role="alert" tone="danger" size="sm">
            {tTotp(`errors.${formError}`)}
          </Text>
        )}
        <Stack gap="sm">
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? tTotp('submitting') : t('continue')}
          </Button>
          <ButtonLink variant="link" href={SECURITY_PATH}>
            {t('cancel')}
          </ButtonLink>
        </Stack>
      </Stack>
    </form>
  );
}
