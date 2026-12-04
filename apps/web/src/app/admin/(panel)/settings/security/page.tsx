import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { applyAdminLocale } from '@/lib/locale';
import { LOGIN_PATH } from '@/lib/login-stage';
import { getSession } from '@/lib/session';

import { AuthenticatorPanel, RecoveryCodesPanel } from './second-factor-panels';
import { SessionsPanel } from './sessions-panel';

export async function generateMetadata() {
  const t = await getTranslations('admin.settings.tabs');
  return { title: t('security') };
}

/** Settings › Security (ticket 18): authenticator, recovery codes, signed-in devices. */
export default async function SecuritySettingsPage() {
  await applyAdminLocale();
  const session = await getSession();
  if (session?.stage !== 'FULL') redirect(LOGIN_PATH);
  return (
    <>
      <AuthenticatorPanel />
      <RecoveryCodesPanel codesLeft={session.recoveryCodesLeft} loginMethod={session.loginMethod} />
      <SessionsPanel />
    </>
  );
}
