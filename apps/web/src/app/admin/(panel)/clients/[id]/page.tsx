import { ClientCardSchema } from '@selfbook/contracts';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { z } from 'zod';

import { adminLoad } from '@/lib/admin-load';
import { applyAdminLocale } from '@/lib/locale';
import { getAdminSalon } from '@/lib/salon';

import { ClientCardView } from './client-card';

export async function generateMetadata() {
  const t = await getTranslations('admin.clients');
  return { title: t('cardTitle') };
}

/** Client card (spec §6): contact, block, booking history, rejected online attempts. */
export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const locale = await applyAdminLocale();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [card, salon] = await Promise.all([
    adminLoad(`/api/admin/clients/${id}`, (b) => ClientCardSchema.parse(b)),
    getAdminSalon(),
  ]);
  return <ClientCardView initial={card} locale={locale} timezone={salon.timezone} />;
}
