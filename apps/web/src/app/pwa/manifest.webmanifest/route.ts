import { getLandingSalon } from '@/lib/salon';

export const dynamic = 'force-dynamic';

/**
 * Web app manifest of the admin panel (spec §9.2: minimal PWA — install to the home screen,
 * no offline, no push). Served outside `/admin`, because browsers fetch manifests without
 * cookies and `/admin` redirects visitors without a session to the login page.
 */
export async function GET(): Promise<Response> {
  let name = '';
  try {
    name = (await getLandingSalon()).name;
  } catch {
    // The manifest still works with a generic name while the API is unavailable.
  }
  const manifest = {
    name: name ? `${name} — Panel` : 'Panel',
    short_name: name || 'Panel',
    start_url: '/admin',
    scope: '/admin',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#1f2328',
    icons: [192, 512].map((size) => ({
      src: `/pwa/icon/${size}`,
      sizes: `${size}x${size}`,
      type: 'image/png',
      purpose: 'any',
    })),
  };
  return Response.json(manifest, {
    headers: {
      'Content-Type': 'application/manifest+json',
      'Cache-Control': 'public, max-age=300',
    },
  });
}
