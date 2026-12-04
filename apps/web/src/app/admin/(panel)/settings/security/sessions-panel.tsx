'use client';

import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

import { Button, ConfirmDialog, Inline, Panel, Text } from '@/components/admin/ui';
import { adminRequest } from '@/lib/admin-request';
import { LOGIN_PATH } from '@/lib/login-stage';

/** "Log out everywhere": ends every session of the account, this one included (spec §2.3). */
export function SessionsPanel() {
  const t = useTranslations('admin.security.sessions');
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function logoutEverywhere() {
    setBusy(true);
    setFailed(false);
    const res = await adminRequest('POST', '/api/auth/logout-all');
    // 401: this session is already gone, so the login page is the right place too.
    if (res.ok || res.status === 401) {
      router.replace(LOGIN_PATH);
      router.refresh();
      return;
    }
    setBusy(false);
    setAsking(false);
    setFailed(true);
  }

  return (
    <Panel title={t('title')}>
      <Text tone="muted" size="sm">
        {t('hint')}
      </Text>
      <Inline>
        <Button variant="danger" onClick={() => setAsking(true)}>
          {t('logoutEverywhere')}
        </Button>
      </Inline>
      <Text role="status" tone="danger" size="sm">
        {failed && t('error')}
      </Text>
      <ConfirmDialog
        open={asking}
        title={t('confirmTitle')}
        message={t('confirm')}
        busy={busy}
        onCancel={() => setAsking(false)}
        onConfirm={() => void logoutEverywhere()}
      />
    </Panel>
  );
}
