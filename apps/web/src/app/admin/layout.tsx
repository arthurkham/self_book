import '@fontsource-variable/inter';
import '../globals.scss';
import '@/components/admin/ui/tokens.scss';

import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { applyAdminLocale } from '@/lib/locale';

export async function generateMetadata(): Promise<Metadata> {
  const locale = await applyAdminLocale();
  const t = await getTranslations({ locale, namespace: 'admin' });
  return {
    title: t('metaTitle'),
    robots: { index: false, follow: false },
    // Minimal PWA (spec §9.2): installable from the browser, opens straight into the panel.
    manifest: '/pwa/manifest.webmanifest',
    icons: { icon: '/pwa/icon/192', apple: '/pwa/icon/180' },
    appleWebApp: { capable: true, title: t('metaTitle'), statusBarStyle: 'default' },
  };
}

export const viewport: Viewport = { themeColor: '#1f2328' };

/** Root layout of the admin panel: admin language from the salon settings (spec §10). */
export default async function AdminRootLayout({ children }: { children: ReactNode }) {
  const locale = await applyAdminLocale();
  // Client components get only their own namespace, not every string of the app.
  const { admin } = await getMessages();
  return (
    <html lang={locale}>
      <body>
        <NextIntlClientProvider messages={{ admin }}>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
