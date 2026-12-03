import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { PageHeader, Stack } from '@/components/admin/ui';
import { applyAdminLocale } from '@/lib/locale';

import { loadAdminCatalog } from '../../load';
import { CategoryForm } from '../category-form';

export async function generateMetadata() {
  const t = await getTranslations('admin.services.categories');
  return { title: t('editTitle') };
}

export default async function EditCategoryPage({ params }: { params: Promise<{ id: string }> }) {
  await applyAdminLocale();
  const { id } = await params;
  const { catalog } = await loadAdminCatalog();
  const category = catalog.categories.find((c) => c.id === id);
  if (!category) notFound();
  const t = await getTranslations('admin.services.categories');
  return (
    <Stack gap="lg">
      <PageHeader title={t('editTitle')} />
      <CategoryForm category={category} />
    </Stack>
  );
}
