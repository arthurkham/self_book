import { getTranslations } from 'next-intl/server';

import { localized } from '../format';
import styles from '../landing.module.scss';
import { Paragraphs } from '../text';
import type { BlockProps } from '../types';

export async function AboutBlock({ salon, locale }: BlockProps) {
  const description = localized(salon.description, locale);
  if (!description) return null;
  const t = await getTranslations('landing.about');
  return (
    <section className={styles.section} aria-labelledby="about-title">
      <div className={styles.container}>
        <h2 id="about-title" className={styles.sectionTitle}>
          {t('title')}
        </h2>
        <div className={styles.prose}>
          <Paragraphs text={description} />
        </div>
      </div>
    </section>
  );
}
