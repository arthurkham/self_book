import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import { getLandingCatalog } from '@/lib/catalog';
import { formatDuration, formatServicePrice, serviceName } from '@/lib/format';

import styles from '../landing.module.scss';
import type { BlockProps } from '../types';

/** Price list: active services grouped by category, in the order set in the admin. */
export async function ServicesBlock({ salon, locale }: BlockProps) {
  const { groups } = await getLandingCatalog();
  if (groups.length === 0) return null;
  const t = await getTranslations('landing.services');
  const labels = {
    from: (price: string) => t('priceFrom', { price }),
    onRequest: t('priceOnRequest'),
  };
  const showGroupTitles = groups.some((g) => g.category !== null);

  return (
    <section className={styles.section} aria-labelledby="services-title" id="services">
      <div className={styles.container}>
        <h2 id="services-title" className={styles.sectionTitle}>
          {t('title')}
        </h2>
        <div className={styles.serviceGroups}>
          {groups.map((group) => (
            <div key={group.category?.id ?? 'none'}>
              {showGroupTitles && (
                <h3 className={styles.serviceGroupTitle}>
                  {group.category ? serviceName(group.category.name, locale) : t('other')}
                </h3>
              )}
              <ul className={styles.serviceList}>
                {group.services.map((s) => {
                  const description = s.description[locale] || s.description.pl;
                  return (
                    <li key={s.id} className={styles.serviceItem}>
                      <div>
                        <p className={styles.serviceItemName}>{serviceName(s.name, locale)}</p>
                        {description && (
                          <p className={styles.serviceItemDescription}>{description}</p>
                        )}
                      </div>
                      <div className={styles.serviceItemMeta}>
                        <span className={styles.serviceItemPrice}>
                          {formatServicePrice(s, salon.currency, locale, labels)}
                        </span>
                        <span>{formatDuration(s.durationMin)}</span>
                        <Link
                          className={styles.bookLink}
                          href={`/book?service=${s.id}`}
                          aria-label={t('bookService', { service: serviceName(s.name, locale) })}
                        >
                          {t('book')}
                        </Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
