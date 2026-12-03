import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { buildIcs } from '@selfbook/contracts';
import { bookingCalendarEvent, getPublicBooking } from '@/lib/booking';
import { getLandingSalon } from '@/lib/salon';

export const dynamic = 'force-dynamic';

/** `.ics` file of a booking, generated in-house (spec §7). */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ publicId: string }> },
): Promise<Response> {
  const { publicId } = await params;
  const [booking, salon] = await Promise.all([getPublicBooking(publicId), getLandingSalon()]);
  if (!booking || booking.status === 'CANCELLED') notFound();

  const locale = salon.landingLanguage;
  const t = await getTranslations({ locale, namespace: 'landing.confirmation' });
  const event = bookingCalendarEvent(booking, salon, locale, (phone) =>
    t('callToChange', { phone }),
  );
  return new Response(buildIcs(event), {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'attachment; filename="booking.ics"',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
