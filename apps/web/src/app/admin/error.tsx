'use client';

import { useTranslations } from 'next-intl';

import { Button, Card, Text } from '@/components/admin/ui';

import styles from './admin.module.scss';

export default function AdminError({ reset }: { reset: () => void }) {
  const t = useTranslations('admin.error');
  return (
    <main className={styles.centeredPage}>
      <Card className={styles.centeredCard}>
        <h1 className={styles.title}>{t('title')}</h1>
        <Text tone="muted">{t('description')}</Text>
        <Button variant="primary" onClick={reset}>
          {t('retry')}
        </Button>
      </Card>
    </main>
  );
}
