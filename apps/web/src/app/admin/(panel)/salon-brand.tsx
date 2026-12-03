import { useTranslations } from 'next-intl';

import styles from './shell.module.scss';

/** Salon name and a "View site ↗" link: the header on desktop, the menu panel on the phone. */
export function SalonBrand({ name }: { name: string }) {
  const t = useTranslations('admin.shell');
  return (
    <div className={styles.brandBlock}>
      <p className={styles.brand}>{name}</p>
      <a className={styles.siteLink} href="/" target="_blank" rel="noopener">
        {t('viewSite')} <span aria-hidden="true">↗</span>
      </a>
    </div>
  );
}
