import Image from 'next/image';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import styles from '../landing.module.scss';
import type { BlockProps } from '../types';

export async function HeroBlock({ salon, config }: BlockProps) {
  const t = await getTranslations('landing.hero');
  const { logo, hero } = config;
  return (
    <header className={styles.hero}>
      <Image
        src={hero.image}
        alt=""
        fill
        priority
        sizes="100vw"
        className={styles.heroImage}
        unoptimized={hero.image.src.endsWith('.svg')}
      />
      <div className={`${styles.container} ${styles.heroContent}`}>
        <Image
          src={logo}
          alt={config.logoAlt ?? salon.name}
          className={styles.logo}
          unoptimized={logo.src.endsWith('.svg')}
        />
        <h1 className={styles.heroTitle}>{salon.name}</h1>
        {salon.address.city && <p className={styles.heroSubtitle}>{salon.address.city}</p>}
        <div className={styles.ctaRow}>
          <Link className={styles.cta} href="/book">
            {t('book')}
          </Link>
          {salon.phone && (
            <a className={styles.ctaSecondary} href={`tel:${salon.phone}`}>
              {t('call')}
            </a>
          )}
        </div>
      </div>
    </header>
  );
}
