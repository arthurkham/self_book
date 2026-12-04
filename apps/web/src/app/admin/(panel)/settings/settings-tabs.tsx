'use client';

import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { Tabs } from '@/components/admin/ui';

const TABS = [
  { href: '/admin/settings/salon', key: 'salon' },
  { href: '/admin/settings/hours', key: 'hours' },
  { href: '/admin/settings/booking', key: 'booking' },
  { href: '/admin/settings/security', key: 'security' },
] as const;

export function SettingsTabs() {
  const t = useTranslations('admin.settings.tabs');
  const pathname = usePathname();
  // A page inside a tab (Security › new authenticator) keeps its tab marked.
  const current =
    TABS.find((tab) => pathname === tab.href || pathname.startsWith(`${tab.href}/`))?.key ??
    'salon';
  return (
    <Tabs
      label={t('label')}
      current={current}
      items={TABS.map(({ href, key }) => ({ key, href, label: t(key) }))}
    />
  );
}
