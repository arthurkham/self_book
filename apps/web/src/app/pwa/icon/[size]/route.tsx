import { ImageResponse } from 'next/og';

import { getLandingSalon } from '@/lib/salon';

export const dynamic = 'force-dynamic';

/** Sizes the manifest and the Apple touch icon ask for. */
const SIZES = new Set([180, 192, 512]);

/** App icon of the admin PWA: the salon's initial on the brand colour, no binary assets. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ size: string }> },
): Promise<Response> {
  const size = Number((await params).size);
  if (!SIZES.has(size)) return new Response('Not found', { status: 404 });
  let initial = 'S';
  try {
    initial = (await getLandingSalon()).name.trim().charAt(0).toUpperCase() || initial;
  } catch {
    // Generic initial while the API is unavailable.
  }
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#1f2328',
        color: '#ffffff',
        fontSize: size * 0.55,
        fontWeight: 700,
      }}
    >
      {initial}
    </div>,
    { width: size, height: size, headers: { 'Cache-Control': 'public, max-age=300' } },
  );
}
