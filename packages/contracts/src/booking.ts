import { z } from 'zod';

import { PriceTypeSchema } from './catalog.js';
import { PhoneSchema } from './phone.js';
import { LocalDateSchema, TimeOfDaySchema } from './schedule.js';

// Guest-facing slot availability (spec §5.3, §7). Times are shown in the salon timezone.

/** Calendar month `YYYY-MM`. */
export const MonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Expected YYYY-MM');

/** `GET /api/booking/availability?serviceId&month`: which days of a month have free slots. */
export const AvailabilityQuerySchema = z.object({
  serviceId: z.uuid(),
  month: MonthSchema,
});
export type AvailabilityQuery = z.infer<typeof AvailabilityQuerySchema>;

export const AvailabilitySchema = z.object({
  month: MonthSchema,
  timezone: z.string(),
  /** Today in the salon timezone. */
  today: LocalDateSchema,
  /** The booking horizon: no slots after this date. */
  lastBookableDate: LocalDateSchema,
  /** Dates of the month with at least one free slot, earliest first. */
  availableDates: z.array(LocalDateSchema),
});
export type Availability = z.infer<typeof AvailabilitySchema>;

/** `GET /api/booking/slots?serviceId&date`: free start times of one day. */
export const SlotsQuerySchema = z.object({
  serviceId: z.uuid(),
  date: LocalDateSchema,
});
export type SlotsQuery = z.infer<typeof SlotsQuerySchema>;

export const SlotSchema = z.object({
  /** UTC instant, sent back when booking (ticket 07). */
  startsAt: z.iso.datetime({ offset: true }),
  /** Local start time in the salon timezone, for display. */
  time: TimeOfDaySchema,
});
export type Slot = z.infer<typeof SlotSchema>;

export const SlotsSchema = z.object({
  date: LocalDateSchema,
  timezone: z.string(),
  slots: z.array(SlotSchema),
});
export type Slots = z.infer<typeof SlotsSchema>;

// ---------- Guest booking (spec §5, §7, §12) ----------

export const BookingErrorCode = {
  /** The slot was taken in the meantime (or is no longer bookable): pick another time. */
  SLOT_TAKEN: 'SLOT_TAKEN',
  /**
   * Refused by an anti-spam rule (honeypot, blocked client, per-phone limit). Deliberately one
   * neutral code: the answer never reveals whether a phone number has bookings or is blocked.
   */
  BOOKING_NOT_ALLOWED: 'BOOKING_NOT_ALLOWED',
  /** Too many bookings from this IP address (spec §8). */
  TOO_MANY_BOOKINGS: 'TOO_MANY_BOOKINGS',
} as const;

/** Why an online booking by a known client was refused; recorded for the admin (spec §8). */
export const BookingRejectionReasonSchema = z.enum(['BLOCKED', 'PHONE_LIMIT']);
export type BookingRejectionReason = z.infer<typeof BookingRejectionReasonSchema>;

export const BookingStatusSchema = z.enum([
  'PENDING',
  'CONFIRMED',
  'COMPLETED',
  'NO_SHOW',
  'CANCELLED',
]);
export type BookingStatus = z.infer<typeof BookingStatusSchema>;

/** 128-bit random id, base64url without padding: the guest confirmation page URL. */
export const BookingPublicIdSchema = z.string().regex(/^[A-Za-z0-9_-]{22}$/, 'Invalid booking id');

/** Short hex hash of the privacy policy text the guest saw (first 12 hex chars of SHA-256). */
export const PrivacyPolicyVersionSchema = z.string().regex(/^[0-9a-f]{12}$/);

export const BOOKING_NAME_MAX = 100;
export const BOOKING_COMMENT_MAX = 1000;

/** `POST /api/booking`: a guest books one service at a free slot. */
export const CreateBookingRequestSchema = z.object({
  serviceId: z.uuid(),
  /** `startsAt` of a slot from `GET /api/booking/slots`. */
  startsAt: z.iso.datetime({ offset: true }),
  name: z.string().trim().min(1).max(BOOKING_NAME_MAX),
  phone: PhoneSchema,
  /** Empty string = not given. */
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.union([z.literal(''), z.email().max(254)]))
    .default(''),
  /** Free text for the master; the form asks not to include health information. */
  comment: z.string().trim().max(BOOKING_COMMENT_MAX).default(''),
  privacyAccepted: z.literal(true, { error: 'Consent is required' }),
  privacyPolicyVersion: PrivacyPolicyVersionSchema,
  /** Honeypot (spec §8): hidden from people, so only bots fill it in. Must stay empty. */
  website: z.string().max(500).default(''),
});
export type CreateBookingRequestInput = z.input<typeof CreateBookingRequestSchema>;
export type CreateBookingRequest = z.output<typeof CreateBookingRequestSchema>;

export const CreateBookingResponseSchema = z.object({ publicId: BookingPublicIdSchema });
export type CreateBookingResponse = z.infer<typeof CreateBookingResponseSchema>;

/**
 * `GET /api/booking/public/:publicId`: what the confirmation page shows.
 * Deliberately no guest name, phone, email or comment: anyone with the link can open it.
 */
export const PublicBookingSchema = z.object({
  publicId: BookingPublicIdSchema,
  status: BookingStatusSchema,
  /** Grows with every change; the `.ics` `SEQUENCE` (ticket 15). */
  version: z.number().int(),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
  items: z.array(
    z.object({
      serviceName: z.object({ pl: z.string(), en: z.string() }),
      durationMin: z.number().int(),
      priceType: PriceTypeSchema,
      priceMinor: z.number().int().nullable(),
    }),
  ),
});
export type PublicBooking = z.infer<typeof PublicBookingSchema>;
