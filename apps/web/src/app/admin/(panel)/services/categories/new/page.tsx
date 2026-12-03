import { getTranslations } from 'next-intl/server';

import { PageHeader, Stack } from '@/components/admin/ui';
import { applyAdminLocale } from '@/lib/locale';

import { CategoryForm } from '../category-form';

export async function generateMetadata() {
  const t = await getTranslations('admin.services.categories');
  return { title: t('createTitle') };
}

export default async function NewCategoryPage() {
  await applyAdminLocale();
  const t = await getTranslations('admin.services.categories');
  return (
    <Stack gap="lg">
      <PageHeader title={t('createTitle')} />
      <CategoryForm category={null} />
    </Stack>
  );
}
