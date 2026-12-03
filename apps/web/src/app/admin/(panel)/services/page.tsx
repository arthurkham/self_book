import { getTranslations } from 'next-intl/server';

import { PageHeader, Stack } from '@/components/admin/ui';
import { applyAdminLocale } from '@/lib/locale';

import { loadAdminCatalog } from './load';
import { ServicesManager } from './services-manager';

export async function generateMetadata() {
  const t = await getTranslations('admin.services');
  return { title: t('title') };
}

export default async function ServicesPage() {
  const locale = await applyAdminLocale();
  const { catalog, currency } = await loadAdminCatalog();
  const t = await getTranslations('admin.services');
  return (
    <Stack gap="lg">
      <PageHeader title={t('title')} />
      <ServicesManager catalog={catalog} currency={currency} locale={locale} />
    </Stack>
  );
}
