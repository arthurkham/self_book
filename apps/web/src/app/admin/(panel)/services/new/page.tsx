import { getTranslations } from 'next-intl/server';

import { PageHeader, Stack } from '@/components/admin/ui';
import { applyAdminLocale } from '@/lib/locale';

import { loadAdminCatalog } from '../load';
import { ServiceForm } from '../service-form';

export async function generateMetadata() {
  const t = await getTranslations('admin.serviceForm');
  return { title: t('titleNew') };
}

export default async function NewServicePage() {
  const locale = await applyAdminLocale();
  const { catalog, currency } = await loadAdminCatalog();
  const t = await getTranslations('admin.serviceForm');
  return (
    <Stack gap="lg">
      <PageHeader title={t('titleNew')} />
      <ServiceForm
        service={null}
        categories={catalog.categories}
        currency={currency}
        locale={locale}
      />
    </Stack>
  );
}
