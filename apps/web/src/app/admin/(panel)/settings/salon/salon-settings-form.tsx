'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  ApiErrorSchema,
  LOCALES,
  LOGIN_EMAIL_ERROR,
  type SalonSettings,
  type SalonSettingsUpdate,
  type SalonSettingsUpdateInput,
  SalonSettingsUpdateSchema,
} from '@selfbook/contracts';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ReactNode, useState } from 'react';
import { type FieldPath, get, useForm } from 'react-hook-form';

import {
  Button,
  Checkbox,
  DescriptionList,
  Field,
  FieldRow,
  Fieldset,
  Input,
  Select,
  Stack,
  StickyActions,
  Text,
  Textarea,
} from '@/components/admin/ui';

import { SaveStatus, type SaveStatusValue } from '../save-status';

type Values = SalonSettingsUpdateInput;

const SLOT_STEPS = [5, 10, 15, 20, 30, 60] as const;
const LINK_KEYS = ['website', 'instagram', 'facebook', 'tiktok', 'map'] as const;

function toFormValues(s: SalonSettings): Values {
  const { timezone: _timezone, currency: _currency, ...editable } = s;
  void _timezone;
  void _currency;
  return editable;
}

/**
 * The salon settings document, edited in two parts (ticket 15a): `profile` is what the landing
 * shows, `booking` how the salon works. Each part saves the whole document (the API takes it
 * whole); the fields of the other part keep their loaded values.
 */
export function SalonSettingsForm({
  settings,
  part,
}: {
  settings: SalonSettings;
  part: 'profile' | 'booking';
}) {
  const t = useTranslations('admin.salonSettings');
  const router = useRouter();
  const [status, setStatus] = useState<SaveStatusValue>(null);
  const {
    register,
    handleSubmit,
    setError,
    reset,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<Values, unknown, SalonSettingsUpdate>({
    resolver: zodResolver(SalonSettingsUpdateSchema),
    defaultValues: toFormValues(settings),
  });

  const onSubmit = handleSubmit(async (values) => {
    setStatus(null);
    let res: Response;
    try {
      res = await fetch('/api/admin/salon-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });
    } catch {
      setStatus({ kind: 'error', message: 'unexpected' });
      return;
    }
    const body: unknown = await res.json().catch(() => null);
    if (res.ok) {
      reset(toFormValues(body as SalonSettings));
      setStatus({ kind: 'saved' });
      router.refresh(); // picks up a changed admin language
      return;
    }
    const error = ApiErrorSchema.safeParse(body).data?.error;
    if (error?.code === 'VALIDATION_ERROR') {
      for (const field of error.fields ?? []) {
        setError(field.path as FieldPath<Values>, { message: field.message });
      }
      setStatus({ kind: 'error', message: 'invalid' });
    } else {
      setStatus({ kind: 'error', message: 'unexpected' });
    }
  });

  /** The translated error of a field, if it has one. */
  const errorFor = (name: FieldPath<Values>) => {
    const error = get(errors, name) as { message?: string } | undefined;
    if (!error) return undefined;
    if (error.message === LOGIN_EMAIL_ERROR) return t('errors.loginEmail');
    if (name === 'name') return t('errors.nameRequired');
    if (name === 'notifications.email') return t('errors.notificationEmail');
    return t('errors.invalid');
  };

  /** A labelled control registered with the form; `control` renders the input itself. */
  const field = (
    name: FieldPath<Values>,
    label: string,
    control: (registered: ReturnType<typeof register>) => ReactNode,
    hint?: string,
  ) => (
    <Field key={name} label={label} hint={hint} error={errorFor(name)}>
      {control(register(name, inputOptions(name)))}
    </Field>
  );
  const text = (name: FieldPath<Values>, label: string, type = 'text', hint?: string) =>
    field(name, label, (p) => <Input {...p} type={type} />, hint);
  const textarea = (name: FieldPath<Values>, label: string, rows: number, hint?: string) =>
    field(name, label, (p) => <Textarea {...p} rows={rows} />, hint);

  return (
    <form onSubmit={onSubmit} noValidate>
      <Stack gap="lg">
        {part === 'profile' ? (
          <>
            <Fieldset legend={t('sections.basics')}>
              {text('name', t('fields.name'))}
              {LOCALES.map((l) =>
                textarea(
                  `description.${l}`,
                  t('fields.description', { locale: l.toUpperCase() }),
                  5,
                  t('hints.paragraphs'),
                ),
              )}
            </Fieldset>

            <Fieldset legend={t('sections.contact')}>
              {text('phone', t('fields.phone'), 'tel', t('hints.phone'))}
              {text('email', t('fields.email'), 'email')}
              {text('address.street', t('fields.street'))}
              <FieldRow>
                {text('address.postalCode', t('fields.postalCode'))}
                {text('address.city', t('fields.city'))}
              </FieldRow>
              {text('address.country', t('fields.country'), 'text', t('hints.country'))}
            </Fieldset>

            <Fieldset legend={t('sections.links')}>
              {LINK_KEYS.map((key) =>
                text(
                  `links.${key}`,
                  t(`fields.links.${key}`),
                  'url',
                  key === 'map' ? t('hints.map') : undefined,
                ),
              )}
            </Fieldset>

            <Fieldset legend={t('sections.privacy')}>
              {LOCALES.map((l) =>
                textarea(
                  `privacyPolicy.${l}`,
                  t('fields.privacyPolicy', { locale: l.toUpperCase() }),
                  10,
                  t('hints.privacy'),
                ),
              )}
            </Fieldset>
          </>
        ) : (
          <>
            <Fieldset legend={t('sections.languages')}>
              {(['landingLanguage', 'adminLanguage'] as const).map((name) =>
                field(name, t(`fields.${name}`), (p) => (
                  <Select {...p}>
                    {LOCALES.map((l) => (
                      <option key={l} value={l}>
                        {t(`languages.${l}`)}
                      </option>
                    ))}
                  </Select>
                )),
              )}
            </Fieldset>

            <Fieldset legend={t('sections.booking')}>
              {field('slotRules.slotStepMin', t('fields.slotStepMin'), (p) => (
                <Select {...p}>
                  {SLOT_STEPS.map((n) => (
                    <option key={n} value={n}>
                      {t('minutes', { count: n })}
                    </option>
                  ))}
                </Select>
              ))}
              {text(
                'slotRules.minLeadTimeMin',
                t('fields.minLeadTimeMin'),
                'number',
                t('hints.minLeadTimeMin'),
              )}
              {text('slotRules.horizonDays', t('fields.horizonDays'), 'number')}
              <Checkbox
                label={t('fields.allowBufferPastClosing')}
                hint={t('hints.allowBufferPastClosing')}
                {...register('slotRules.allowBufferPastClosing')}
              />
              {text(
                'antiSpam.maxActiveFutureBookingsPerPhone',
                t('fields.maxActiveFutureBookingsPerPhone'),
                'number',
                t('hints.maxActiveFutureBookingsPerPhone'),
              )}
            </Fieldset>

            <Fieldset legend={t('sections.notifications')}>
              <Text tone="muted" size="sm">
                {t('hints.notifications')}
              </Text>
              <Checkbox
                label={t('fields.separateNotificationEmail')}
                hint={t('hints.separateNotificationEmail')}
                {...register('notifications.separateEmail')}
              />
              {watch('notifications.separateEmail') &&
                text('notifications.email', t('fields.notificationEmail'), 'email')}
            </Fieldset>

            <Fieldset legend={t('sections.fixed')}>
              <DescriptionList
                variant="inline"
                items={[
                  { label: t('fields.timezone'), value: settings.timezone },
                  { label: t('fields.currency'), value: settings.currency },
                ]}
              />
              <Text tone="muted" size="sm">
                {t('hints.fixed')}
              </Text>
            </Fieldset>
          </>
        )}

        <StickyActions
          status={
            <>
              {part === 'profile' && (
                <Text tone="muted" size="sm">
                  {t('hints.landingDelay')}
                </Text>
              )}
              <SaveStatus status={status} saved={t('saved')} error={(m) => t(`errors.${m}`)} />
            </>
          }
        >
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            {isSubmitting ? t('saving') : t('save')}
          </Button>
        </StickyActions>
      </Stack>
    </form>
  );
}

/** Numeric inputs and selects deliver strings; the schema expects numbers. */
function inputOptions(name: string) {
  return name.startsWith('slotRules.') || name.startsWith('antiSpam.')
    ? { setValueAs: (v: unknown) => (v === '' || v === undefined ? v : Number(v)) }
    : undefined;
}
