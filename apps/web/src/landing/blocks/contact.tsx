import { getTranslations } from 'next-intl/server';

import { groupLabel, groupOpeningHours } from '@/lib/opening-hours';
import { getLandingOpeningHours } from '@/lib/schedule';

import { addressLines, displayPhone, mapUrl } from '../format';
import styles from '../landing.module.scss';
import type { BlockProps } from '../types';

const SOCIALS = ['instagram', 'facebook', 'tiktok', 'website'] as const;

export async function ContactBlock({ salon, locale }: BlockProps) {
  const t = await getTranslations('landing.contact');
  const lines = addressLines(salon.address);
  const map = mapUrl(salon);
  const socials = SOCIALS.filter((key) => salon.links[key]);
  const hours = groupOpeningHours(await getLandingOpeningHours());

  return (
    <section className={styles.section} aria-labelledby="contact-title" id="contact">
      <div className={styles.container}>
        <h2 id="contact-title" className={styles.sectionTitle}>
          {t('title')}
        </h2>
        <div className={styles.contactGrid}>
          {lines.length > 0 && (
            <div>
              <p className={styles.contactLabel}>{t('address')}</p>
              <address className={styles.contactItem} style={{ fontStyle: 'normal' }}>
                {lines.map((line) => (
                  <div key={line}>{line}</div>
                ))}
              </address>
              {map && (
                <a className={styles.link} href={map} target="_blank" rel="noopener noreferrer">
                  {t('showOnMap')}
                </a>
              )}
            </div>
          )}
          {hours.length > 0 && (
            <div>
              <p className={styles.contactLabel}>{t('openingHours')}</p>
              <dl className={styles.openingHours}>
                {hours.map((group) => (
                  <div key={group.from} className={styles.openingHoursRow}>
                    <dt>{groupLabel(group, locale)}</dt>
                    <dd>{group.hours.length > 0 ? group.hours.join(', ') : t('closed')}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {(salon.phone || salon.email) && (
            <div>
              <p className={styles.contactLabel}>{t('reachUs')}</p>
              {salon.phone && (
                <p className={styles.contactItem}>
                  <a className={styles.link} href={`tel:${salon.phone}`}>
                    {displayPhone(salon.phone)}
                  </a>
                </p>
              )}
              {salon.email && (
                <p className={styles.contactItem}>
                  <a className={styles.link} href={`mailto:${salon.email}`}>
                    {salon.email}
                  </a>
                </p>
              )}
            </div>
          )}
          {socials.length > 0 && (
            <div>
              <p className={styles.contactLabel}>{t('follow')}</p>
              <ul className={styles.socials}>
                {socials.map((key) => (
                  <li key={key}>
                    <a
                      className={styles.link}
                      href={salon.links[key]}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {t(`social.${key}`)}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
