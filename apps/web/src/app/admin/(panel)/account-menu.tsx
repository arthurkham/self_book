'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { Menu, MenuItem, VisuallyHidden } from '@/components/admin/ui';

import { useLogout } from '../use-logout';

/**
 * Desktop account menu (ticket 15a): the login email opens a small menu with "Security" and
 * "Log out". On the phone the same lives in the slide-in menu.
 */
export function AccountMenu({ email }: { email: string }) {
  const t = useTranslations('admin.shell');
  const { logout, pending } = useLogout();
  const router = useRouter();
  return (
    <Menu
      variant="button"
      trigger={
        <>
          <VisuallyHidden>{t('account')}: </VisuallyHidden>
          {email}
          <span aria-hidden="true">&nbsp;▾</span>
        </>
      }
    >
      <MenuItem onClick={() => router.push('/admin/settings/security')}>{t('security')}</MenuItem>
      <MenuItem onClick={() => void logout()} disabled={pending}>
        {t('logout')}
      </MenuItem>
    </Menu>
  );
}
