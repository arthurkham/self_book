'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';

import styles from './shell.module.scss';

/** Main sections (ticket 15a): top tabs on desktop, the slide-in menu on the phone. */
export const NAV_ITEMS = [
  { href: '/admin/calendar', match: '/admin/calendar', key: 'calendar' },
  { href: '/admin/clients', match: '/admin/clients', key: 'clients' },
  { href: '/admin/services', match: '/admin/services', key: 'services' },
  { href: '/admin/settings/salon', match: '/admin/settings', key: 'settings' },
] as const;

export function AdminNav() {
  const t = useTranslations('admin.nav');
  const pathname = usePathname();
  return (
    <nav className={styles.nav} aria-label={t('label')}>
      <ul className={styles.navList}>
        {NAV_ITEMS.map(({ href, match, key }) => (
          <li key={href}>
            <Link
              href={href}
              className={styles.navLink}
              aria-current={isCurrent(pathname, match) ? 'page' : undefined}
            >
              {t(key)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** `/admin` matches only itself; other items also match their sub-pages. */
export function isCurrent(pathname: string, href: string): boolean {
  return href === '/admin'
    ? pathname === href
    : pathname === href || pathname.startsWith(`${href}/`);
}
