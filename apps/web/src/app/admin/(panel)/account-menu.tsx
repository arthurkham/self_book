'use client';

import { useTranslations } from 'next-intl';

import { Menu, MenuItem, VisuallyHidden } from '@/components/admin/ui';

import { useLogout } from '../use-logout';

/**
 * Desktop account menu (ticket 15a): the login email opens a small menu with "Log out"
 * (M2 adds "Security" here). On the phone the same lives in the slide-in menu.
 */
export function AccountMenu({ email }: { email: string }) {
  const t = useTranslations('admin.shell');
  const { logout, pending } = useLogout();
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
      <MenuItem onClick={() => void logout()} disabled={pending}>
        {t('logout')}
      </MenuItem>
    </Menu>
  );
}
