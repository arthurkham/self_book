import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { PageHeader, Stack } from '@/components/admin/ui';
import { applyAdminLocale } from '@/lib/locale';

import { loadAdminCatalog } from '../load';
import { ServiceForm } from '../service-form';

export async function generateMetadata() {
  const t = await getTranslations('admin.serviceForm');
  return { title: t('titleEdit') };
}

export default async function EditServicePage({ params }: { params: Promise<{ id: string }> }) {
  const locale = await applyAdminLocale();
  const { id } = await params;
  const { catalog, currency } = await loadAdminCatalog();
  const service = catalog.services.find((s) => s.id === id);
  if (!service) notFound();
  const t = await getTranslations('admin.serviceForm');
  return (
    <Stack gap="lg">
      <PageHeader title={t('titleEdit')} />
      <ServiceForm
        service={service}
        categories={catalog.categories}
        currency={currency}
        locale={locale}
      />
    </Stack>
  );
}
