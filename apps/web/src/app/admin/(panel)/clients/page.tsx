import { ClientListSchema, ClientSearchQuerySchema } from '@selfbook/contracts';
import { getTranslations } from 'next-intl/server';

import { PageHeader, Stack } from '@/components/admin/ui';
import { adminLoad } from '@/lib/admin-load';
import { applyAdminLocale } from '@/lib/locale';
import { getAdminSalon } from '@/lib/salon';

import { ClientsList } from './clients-list';

export async function generateMetadata() {
  const t = await getTranslations('admin.clients');
  return { title: t('title') };
}

/** Client list with search (spec §6). `?q=` keeps the search in the URL. */
export default async function ClientsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const locale = await applyAdminLocale();
  const raw = (await searchParams).q;
  const { q } = ClientSearchQuerySchema.parse({
    q: typeof raw === 'string' ? raw.slice(0, 100) : '',
  });
  const [initial, salon] = await Promise.all([
    adminLoad(`/api/admin/clients?q=${encodeURIComponent(q)}`, (b) => ClientListSchema.parse(b)),
    getAdminSalon(),
  ]);
  const t = await getTranslations('admin.clients');
  return (
    <Stack gap="lg">
      <PageHeader title={t('title')} />
      <ClientsList initialQuery={q} initial={initial} locale={locale} timezone={salon.timezone} />
    </Stack>
  );
}
