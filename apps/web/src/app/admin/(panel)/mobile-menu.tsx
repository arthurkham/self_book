'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { Button, ButtonLink, Dialog, Text } from '@/components/admin/ui';

import { isCurrent, NAV_ITEMS } from './admin-nav';
import { SalonBrand } from './salon-brand';
import styles from './shell.module.scss';
import { useLogout } from '../use-logout';

/**
 * Phone navigation (ticket 15a): "☰" in the header opens a panel sliding in from the left with
 * the sections, the signed-in email, "Security" and "Log out". Hidden from 768px, where the top tabs are
 * shown instead.
 */
export function MobileMenu({ salonName, email }: { salonName: string; email: string }) {
  const t = useTranslations('admin');
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const { logout, pending } = useLogout();

  // A followed link closes the menu.
  useEffect(() => setOpen(false), [pathname]);

  return (
    <>
      <Button
        icon
        className={styles.menuToggle}
        aria-label={t('menu.open')}
        aria-expanded={open}
        aria-controls="admin-mobile-menu"
        onClick={() => setOpen(true)}
      >
        <span aria-hidden="true">☰</span>
      </Button>
      <Dialog
        id="admin-mobile-menu"
        open={open}
        onClose={() => setOpen(false)}
        placement="start"
        closeOnBackdrop
        aria-label={t('nav.label')}
      >
        <div className={styles.drawerHeader}>
          <SalonBrand name={salonName} />
          <Button
            variant="ghost"
            icon
            className={styles.drawerClose}
            aria-label={t('menu.close')}
            onClick={() => setOpen(false)}
          >
            ×
          </Button>
        </div>
        <nav aria-label={t('nav.label')}>
          <ul className={styles.drawerList}>
            {NAV_ITEMS.map(({ href, match, key }) => (
              <li key={href}>
                <Link
                  href={href}
                  className={styles.drawerLink}
                  aria-current={isCurrent(pathname, match) ? 'page' : undefined}
                  onClick={() => setOpen(false)}
                >
                  {t(`nav.${key}`)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className={styles.drawerFooter}>
          <Text tone="muted" size="sm" className={styles.email}>
            {t('shell.signedInAs', { email })}
          </Text>
          <ButtonLink variant="link" href="/admin/settings/security" onClick={() => setOpen(false)}>
            {t('shell.security')}
          </ButtonLink>
          <Button onClick={() => void logout()} disabled={pending}>
            {t('shell.logout')}
          </Button>
        </div>
      </Dialog>
    </>
  );
}
