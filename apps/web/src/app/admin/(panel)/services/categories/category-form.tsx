'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { ServiceCategory } from '@selfbook/contracts';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';

import {
  Button,
  Field,
  Fieldset,
  Inline,
  Input,
  Stack,
  StickyActions,
  Text,
} from '@/components/admin/ui';
import { adminRequest } from '@/lib/admin-request';

const FormSchema = z.object({
  name: z.object({ pl: z.string().trim().min(1).max(80), en: z.string().trim().max(80) }),
});
type FormValues = z.infer<typeof FormSchema>;

/** Where the categories list lives: Services › Categories tab. */
const LIST_URL = '/admin/services?tab=categories';

/**
 * A new or an existing category (ticket 15a): the same page shape as the service form, so
 * adding a category and adding a service look and work alike. Name in Polish (required) and
 * English (optional).
 */
export function CategoryForm({ category }: { category: ServiceCategory | null }) {
  const t = useTranslations('admin.services.categories');
  const router = useRouter();
  const [formError, setFormError] = useState<'invalid' | 'notFound' | 'unexpected' | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(FormSchema),
    defaultValues: { name: category?.name ?? { pl: '', en: '' } },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const res = category
      ? await adminRequest('PUT', `/api/admin/service-categories/${category.id}`, values)
      : await adminRequest('POST', '/api/admin/service-categories', values);
    if (res.ok) {
      router.push(LIST_URL);
      router.refresh();
      return;
    }
    setFormError(
      res.code === 'VALIDATION_ERROR' ? 'invalid' : res.status === 404 ? 'notFound' : 'unexpected',
    );
  });

  return (
    <form onSubmit={onSubmit} noValidate>
      <Stack gap="lg">
        <Fieldset legend={t('basics')}>
          <Field label={t('namePl')} error={errors.name?.pl && t('errors.nameRequired')}>
            <Input maxLength={80} {...register('name.pl')} />
          </Field>
          <Field label={t('nameEn')}>
            <Input maxLength={80} {...register('name.en')} />
          </Field>
        </Fieldset>

        <StickyActions
          status={
            formError && (
              <Text role="alert" tone="danger" size="sm">
                {t(`errors.${formError}`)}
              </Text>
            )
          }
        >
          <Inline>
            <Button onClick={() => router.push(LIST_URL)}>{t('cancel')}</Button>
            <Button type="submit" variant="primary" disabled={isSubmitting}>
              {isSubmitting ? t('saving') : t('save')}
            </Button>
          </Inline>
        </StickyActions>
      </Stack>
    </form>
  );
}
