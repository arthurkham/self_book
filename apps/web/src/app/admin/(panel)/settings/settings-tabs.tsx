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
  const current = TABS.find((tab) => tab.href === pathname)?.key ?? 'salon';
  return (
    <Tabs
      label={t('label')}
      current={current}
      items={TABS.map(({ href, key }) => ({ key, href, label: t(key) }))}
    />
  );
}
