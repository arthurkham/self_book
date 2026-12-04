import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { applyAdminLocale } from '@/lib/locale';
import { LOGIN_PATH } from '@/lib/login-stage';
import { getSession } from '@/lib/session';

import { ReplaceAuthenticator } from './replace-authenticator';

export async function generateMetadata() {
  const t = await getTranslations('admin.security.authenticator');
  return { title: t('title') };
}

/**
 * Settings › Security › new authenticator (ADR-0005). A session opened with a recovery code is
 * asked for the password only; any other also for a code of the current app.
 */
export default async function ReplaceAuthenticatorPage() {
  await applyAdminLocale();
  const session = await getSession();
  if (session?.stage !== 'FULL') redirect(LOGIN_PATH);
  return <ReplaceAuthenticator needsCode={session.loginMethod !== 'RECOVERY_CODE'} />;
}
