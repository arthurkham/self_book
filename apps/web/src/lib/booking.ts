import {
  BookingPublicIdSchema,
  type CalendarEvent,
  type Locale,
  type PublicBooking,
  PublicBookingSchema,
  type PublicSalon,
} from '@selfbook/contracts';
import { cache } from 'react';

import { addressLines, displayPhone } from '@/landing/format';

import { apiGet, APP_ORIGIN } from './api';
import { serviceName } from './format';

/** A booking for its confirmation page, or null if the id is malformed or unknown. Never cached. */
export const getPublicBooking = cache(async (publicId: string): Promise<PublicBooking | null> => {
  if (!BookingPublicIdSchema.safeParse(publicId).success) return null;
  const res = await apiGet(`/api/booking/public/${publicId}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Booking request failed with HTTP ${res.status}`);
  return PublicBookingSchema.parse(await res.json());
});

export const confirmationPath = (publicId: string) => `/booking/${publicId}`;

/** Title of the booked services, e.g. `Manicure hybrydowy`. */
export function bookingTitle(booking: PublicBooking, locale: Locale): string {
  return booking.items.map((i) => serviceName(i.serviceName, locale)).join(', ');
}

/** The calendar entry offered on the confirmation page (.ics and Google Calendar). */
export function bookingCalendarEvent(
  booking: PublicBooking,
  salon: PublicSalon,
  locale: Locale,
  callToChange: (phone: string) => string,
): CalendarEvent {
  const url = `${APP_ORIGIN}${confirmationPath(booking.publicId)}`;
  return {
    uid: `${booking.publicId}@selfbook`,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    title: [bookingTitle(booking, locale), salon.name].filter(Boolean).join(' — '),
    location: [salon.name, ...addressLines(salon.address)].filter(Boolean).join(', '),
    description: [salon.phone && callToChange(displayPhone(salon.phone)), url]
      .filter(Boolean)
      .join('\n'),
    url,
    // Version 1 = never changed = SEQUENCE 0; every change (e.g. a move) raises it.
    sequence: booking.version - 1,
  };
}
