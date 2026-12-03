import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { Card } from '@/components/admin/ui';
import { applyAdminLocale } from '@/lib/locale';
import { getCurrentUser } from '@/lib/session';

import styles from '../admin.module.scss';
import { LoginForm } from './login-form';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  await applyAdminLocale();
  if (await getCurrentUser()) redirect('/admin');
  const t = await getTranslations('admin.login');

  return (
    <main className={styles.centeredPage}>
      <Card className={styles.centeredCard}>
        <h1 className={styles.title}>{t('title')}</h1>
        <LoginForm />
      </Card>
    </main>
  );
}
