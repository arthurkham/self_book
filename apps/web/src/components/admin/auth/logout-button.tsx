'use client';

import { useTranslations } from 'next-intl';

import { useLogout } from '@/app/admin/use-logout';
import { Button } from '@/components/admin/ui';

/** Leaves an unfinished login: the session is deleted and the password form comes back. */
export function LogoutButton() {
  const t = useTranslations('admin.shell');
  const { logout, pending } = useLogout();
  return (
    <Button variant="link" onClick={() => void logout()} disabled={pending}>
      {t('logout')}
    </Button>
  );
}
