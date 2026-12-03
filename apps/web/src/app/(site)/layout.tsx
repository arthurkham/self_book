import '@fontsource-variable/inter';
import '../globals.scss';
// The overlay's theme.css (brand tokens) is loaded with its config, for every public page.
import '@overlay';

import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages } from 'next-intl/server';
import type { ReactNode } from 'react';

import { APP_ORIGIN } from '@/lib/api';
import { applyLandingLocale } from '@/lib/locale';

export const metadata: Metadata = {
  metadataBase: new URL(APP_ORIGIN),
};

/** Root layout of the public site: landing language from the salon settings. */
export default async function SiteLayout({ children }: { children: ReactNode }) {
  const locale = await applyLandingLocale();
  // Client components get only their own namespace, not every string of the app.
  const { landing } = await getMessages();
  return (
    <html lang={locale}>
      <body>
        <NextIntlClientProvider messages={{ landing }}>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
