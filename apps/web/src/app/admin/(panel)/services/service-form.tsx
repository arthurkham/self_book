'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  type Locale,
  PriceTypeSchema,
  type Service,
  SERVICE_BUFFER_MIN,
  SERVICE_DURATION_MIN,
  type ServiceCategory,
  type ServiceInput,
} from '@selfbook/contracts';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { type FieldPath, get, useForm } from 'react-hook-form';
import { z } from 'zod';

import {
  Button,
  Checkbox,
  Field,
  FieldRow,
  Fieldset,
  Inline,
  Input,
  Radio,
  RadioGroup,
  Select,
  Stack,
  StickyActions,
  Text,
  Textarea,
} from '@/components/admin/ui';
import { adminRequest } from '@/lib/admin-request';
import { minorToPriceInput, parsePriceToMinor, serviceName } from '@/lib/format';

/** Form shape: price is typed as text (`120,50`) and converted to minor units on submit. */
const FormSchema = z
  .object({
    categoryId: z.string(),
    name: z.object({ pl: z.string().trim().min(1).max(120), en: z.string().trim().max(120) }),
    description: z.object({ pl: z.string().trim().max(1000), en: z.string().trim().max(1000) }),
    durationMin: z.coerce
      .number()
      .int()
      .min(SERVICE_DURATION_MIN.min)
      .max(SERVICE_DURATION_MIN.max),
    bufferAfterMin: z.coerce.number().int().min(SERVICE_BUFFER_MIN.min).max(SERVICE_BUFFER_MIN.max),
    priceType: PriceTypeSchema,
    price: z.string(),
    isActive: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.priceType !== 'ON_REQUEST' && parsePriceToMinor(v.price) === null) {
      ctx.addIssue({ code: 'custom', path: ['price'], message: 'Invalid price' });
    }
  });
type FormInput = z.input<typeof FormSchema>;
type FormOutput = z.output<typeof FormSchema>;

/** API field paths that are named differently in the form. */
const API_TO_FORM: Record<string, FieldPath<FormInput>> = { priceMinor: 'price' };

function toInput(v: FormOutput): ServiceInput {
  return {
    categoryId: v.categoryId || null,
    name: v.name,
    description: v.description,
    durationMin: v.durationMin,
    bufferAfterMin: v.bufferAfterMin,
    priceType: v.priceType,
    priceMinor: v.priceType === 'ON_REQUEST' ? null : parsePriceToMinor(v.price),
    isActive: v.isActive,
  };
}

function toForm(s: Service | null, locale: Locale): FormInput {
  return {
    categoryId: s?.categoryId ?? '',
    name: s?.name ?? { pl: '', en: '' },
    description: s?.description ?? { pl: '', en: '' },
    durationMin: s?.durationMin ?? 60,
    bufferAfterMin: s?.bufferAfterMin ?? 0,
    priceType: s?.priceType ?? 'FIXED',
    price: s?.priceMinor != null ? minorToPriceInput(s.priceMinor, locale) : '',
    isActive: s?.isActive ?? true,
  };
}

export function ServiceForm(props: {
  service: Service | null;
  categories: ServiceCategory[];
  currency: string;
  locale: Locale;
}) {
  const t = useTranslations('admin.serviceForm');
  const router = useRouter();
  const [formError, setFormError] = useState<'invalid' | 'unexpected' | 'notFound' | null>(null);
  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(FormSchema),
    defaultValues: toForm(props.service, props.locale),
  });
  const priceType = watch('priceType');

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const res = props.service
      ? await adminRequest('PUT', `/api/admin/services/${props.service.id}`, toInput(values))
      : await adminRequest('POST', '/api/admin/services', toInput(values));
    if (res.ok) {
      router.push('/admin/services');
      router.refresh();
      return;
    }
    if (res.code === 'VALIDATION_ERROR') {
      for (const f of res.fields) {
        setError(API_TO_FORM[f.path] ?? (f.path as FieldPath<FormInput>), { message: f.message });
      }
      setFormError('invalid');
    } else {
      setFormError(res.status === 404 ? 'notFound' : 'unexpected');
    }
  });

  /** The translated error of a field, if it has one. */
  const errorFor = (name: FieldPath<FormInput>) =>
    get(errors, name) ? t(`errors.${name.replace('.', '_')}` as 'errors.name_pl') : undefined;

  return (
    <form onSubmit={onSubmit} noValidate>
      <Stack gap="lg">
        <Fieldset legend={t('sections.basics')}>
          <Field label={t('fields.namePl')} error={errorFor('name.pl')}>
            <Input {...register('name.pl')} />
          </Field>
          <Field label={t('fields.nameEn')} hint={t('hints.nameEn')} error={errorFor('name.en')}>
            <Input {...register('name.en')} />
          </Field>
          <Field label={t('fields.category')} error={errorFor('categoryId')}>
            <Select {...register('categoryId')}>
              <option value="">{t('noCategory')}</option>
              {props.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {serviceName(c.name, props.locale)}
                </option>
              ))}
            </Select>
          </Field>
          {(['pl', 'en'] as const).map((l) => (
            <Field
              key={l}
              label={t('fields.description', { locale: l.toUpperCase() })}
              error={errorFor(`description.${l}`)}
            >
              <Textarea rows={3} {...register(`description.${l}`)} />
            </Field>
          ))}
        </Fieldset>

        <Fieldset legend={t('sections.time')}>
          <FieldRow>
            <Field label={t('fields.durationMin')} error={errorFor('durationMin')}>
              <Input
                type="number"
                inputMode="numeric"
                min={SERVICE_DURATION_MIN.min}
                max={SERVICE_DURATION_MIN.max}
                step={5}
                {...register('durationMin')}
              />
            </Field>
            <Field label={t('fields.bufferAfterMin')} error={errorFor('bufferAfterMin')}>
              <Input
                type="number"
                inputMode="numeric"
                min={SERVICE_BUFFER_MIN.min}
                max={SERVICE_BUFFER_MIN.max}
                step={5}
                {...register('bufferAfterMin')}
              />
            </Field>
          </FieldRow>
          <Text tone="muted" size="sm">
            {t('hints.buffer')}
          </Text>
        </Fieldset>

        <Fieldset legend={t('sections.price')}>
          <RadioGroup label={t('fields.priceType')}>
            {PriceTypeSchema.options.map((type) => (
              <Radio
                key={type}
                value={type}
                label={t(`priceTypes.${type}`)}
                {...register('priceType')}
              />
            ))}
          </RadioGroup>
          {priceType !== 'ON_REQUEST' && (
            <Field
              label={t('fields.price', { currency: props.currency })}
              error={errorFor('price')}
            >
              <Input inputMode="decimal" {...register('price')} />
            </Field>
          )}
        </Fieldset>

        <Fieldset legend={t('sections.visibility')}>
          <Checkbox
            label={t('fields.isActive')}
            hint={t('hints.isActive')}
            {...register('isActive')}
          />
        </Fieldset>

        <StickyActions
          status={
            formError && (
              <Text role="alert" tone="danger" size="sm">
                {t(`formErrors.${formError}`)}
              </Text>
            )
          }
        >
          <Inline>
            <Button onClick={() => router.push('/admin/services')}>{t('cancel')}</Button>
            <Button type="submit" variant="primary" disabled={isSubmitting}>
              {isSubmitting ? t('saving') : t('save')}
            </Button>
          </Inline>
        </StickyActions>
      </Stack>
    </form>
  );
}
