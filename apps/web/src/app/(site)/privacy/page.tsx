import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import { Footer } from '@/landing/footer';
import styles from '@/landing/landing.module.scss';
import { Paragraphs } from '@/landing/text';
import { applyLandingLocale } from '@/lib/locale';
import { privacyPolicyText } from '@/lib/privacy';
import { getLandingSalon } from '@/lib/salon';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const salon = await getLandingSalon();
  const t = await getTranslations({ locale: salon.landingLanguage, namespace: 'landing.privacy' });
  return {
    title: [t('title'), salon.name].filter(Boolean).join(' · '),
    alternates: { canonical: '/privacy' },
  };
}

/** Privacy policy (spec §11, §12): the salon's own text, or the overlay template until it exists. */
export default async function PrivacyPage() {
  const locale = await applyLandingLocale();
  const salon = await getLandingSalon();
  const t = await getTranslations('landing.privacy');
  const text = privacyPolicyText(salon, locale);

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
          <div className={styles.prose}>
            <Paragraphs text={text} />
          </div>
        </div>
      </main>
      <Footer salonName={salon.name} />
    </div>
  );
}
