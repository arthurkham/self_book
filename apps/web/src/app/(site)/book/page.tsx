import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import { BookingPicker, type PickerGroup } from '@/booking/booking-picker';
import { todayIn } from '@/booking/calendar';
import { Footer } from '@/landing/footer';
import styles from '@/landing/landing.module.scss';
import { getLandingCatalog } from '@/lib/catalog';
import { formatDuration, formatServicePrice, serviceName } from '@/lib/format';
import { displayPhone } from '@/landing/format';
import { applyLandingLocale } from '@/lib/locale';
import { privacyPolicyText, privacyPolicyVersion } from '@/lib/privacy';
import { getLandingSalon } from '@/lib/salon';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const salon = await getLandingSalon();
  const t = await getTranslations({ locale: salon.landingLanguage, namespace: 'landing.booking' });
  return {
    title: [t('title'), salon.name].filter(Boolean).join(' · '),
    alternates: { canonical: '/book' },
  };
}

/**
 * Guest booking (spec §7): pick a service, a date and a time, then fill in the details.
 * `?service=<id>` preselects a service.
 */
export default async function BookPage({
  searchParams,
}: {
  searchParams: Promise<{ service?: string | string[] }>;
}) {
  const locale = await applyLandingLocale();
  const [salon, catalog, params] = await Promise.all([
    getLandingSalon(),
    getLandingCatalog(),
    searchParams,
  ]);
  const t = await getTranslations('landing.booking');
  const tServices = await getTranslations('landing.services');
  const labels = {
    from: (price: string) => tServices('priceFrom', { price }),
    onRequest: tServices('priceOnRequest'),
  };
  const groups: PickerGroup[] = catalog.groups.map((g) => ({
    title: g.category ? serviceName(g.category.name, locale) : null,
    services: g.services.map((s) => ({
      id: s.id,
      name: serviceName(s.name, locale),
      meta: `${formatDuration(s.durationMin)} · ${formatServicePrice(s, salon.currency, locale, labels)}`,
    })),
  }));
  const showOther = groups.some((g) => g.title !== null);
  const preselected = typeof params.service === 'string' ? params.service : null;

  return (
    <div className={styles.page}>
      <main className={styles.section}>
        <div className={styles.container}>
          <p>
            <Link className={styles.link} href="/">
              ← {salon.name || t('back')}
            </Link>
          </p>
          <h1 className={styles.sectionTitle}>{t('title')}</h1>
          {groups.length === 0 ? (
            <p>{t('noServices')}</p>
          ) : (
            <BookingPicker
              groups={groups.map((g) => ({
                ...g,
                title: g.title ?? (showOther ? tServices('other') : null),
              }))}
              locale={locale}
              timezone={salon.timezone}
              initialMonth={todayIn(salon.timezone).slice(0, 7)}
              initialServiceId={preselected}
              privacyPolicyVersion={privacyPolicyVersion(privacyPolicyText(salon, locale))}
              salonPhone={salon.phone ? displayPhone(salon.phone) : ''}
            />
          )}
        </div>
      </main>
      <Footer salonName={salon.name} />
    </div>
  );
}
