import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

import styles from './landing.module.scss';

export async function Footer({ salonName }: { salonName: string }) {
  const t = await getTranslations('landing.footer');
  return (
    <footer className={styles.footer}>
      <div className={`${styles.container} ${styles.footerRow}`}>
        <span>
          © {new Date().getFullYear()} {salonName}
        </span>
        <Link className={styles.link} href="/privacy">
          {t('privacy')}
        </Link>
      </div>
    </footer>
  );
}
