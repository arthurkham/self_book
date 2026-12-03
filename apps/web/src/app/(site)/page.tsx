import config from '@overlay';
import type { Metadata } from 'next';

import { BLOCKS } from '@/landing/blocks';
import { localized } from '@/landing/format';
import { Footer } from '@/landing/footer';
import { beautySalonJsonLd, serializeJsonLd } from '@/landing/json-ld';
import styles from '@/landing/landing.module.scss';
import { APP_ORIGIN } from '@/lib/api';
import { applyLandingLocale } from '@/lib/locale';
import { getLandingSalon } from '@/lib/salon';
import { getLandingOpeningHours } from '@/lib/schedule';

// Rendered on the server per request from a salon profile cached for up to 10 s
// (lib/salon.ts), so the image build never needs a running API.
export const dynamic = 'force-dynamic';

const DESCRIPTION_MAX = 160;

export async function generateMetadata(): Promise<Metadata> {
  const salon = await getLandingSalon();
  const description = localized(salon.description, salon.landingLanguage).slice(0, DESCRIPTION_MAX);
  return {
    title: salon.name || undefined,
    description: description || undefined,
    alternates: { canonical: '/' },
    openGraph: {
      type: 'website',
      title: salon.name || undefined,
      description: description || undefined,
      url: '/',
      images: [{ url: config.hero.image.src }],
    },
  };
}

export default async function LandingPage() {
  const locale = await applyLandingLocale();
  const [salon, openingHours] = await Promise.all([getLandingSalon(), getLandingOpeningHours()]);
  const jsonLd = beautySalonJsonLd(
    salon,
    openingHours,
    APP_ORIGIN,
    new URL(config.logo.src, APP_ORIGIN).href,
  );

  return (
    <div className={styles.page}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />
      <main>
        {config.blocks.map((id) => {
          const Block = BLOCKS[id];
          return <Block key={id} salon={salon} locale={locale} config={config} />;
        })}
      </main>
      <Footer salonName={salon.name} />
    </div>
  );
}
