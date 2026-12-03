import { getTranslations } from 'next-intl/server';

import { ButtonLink, PageHeader, Text } from '@/components/admin/ui';
import { applyAdminLocale } from '@/lib/locale';

import styles from './shell.module.scss';

/** Unknown admin address or a record that no longer exists (ticket 15a). */
export default async function AdminNotFound() {
  await applyAdminLocale();
  const t = await getTranslations('admin.notFound');
  return (
    <div className={styles.notFound}>
      <PageHeader title={t('title')} />
      <Text tone="muted">{t('text')}</Text>
      <ButtonLink variant="primary" href="/admin/calendar">
        {t('back')}
      </ButtonLink>
    </div>
  );
}
