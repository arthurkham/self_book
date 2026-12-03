import { z } from 'zod';

import { BOOKING_NAME_MAX, BookingRejectionReasonSchema, BookingStatusSchema } from './booking.js';
import { OptionalPhoneSchema, PhoneSchema } from './phone.js';

// Clients in the admin panel (spec §6, §8).

const Instant = z.iso.datetime({ offset: true });
const LocalizedName = z.object({ pl: z.string(), en: z.string() });

export const CLIENT_PAGE_SIZE = 30;
export const CLIENT_SEARCH_MAX = 100;
export const BLOCK_REASON_MAX = 500;

/**
 * `GET /api/admin/clients?q&offset&limit`: by name (case-insensitive) or phone digits.
 * `?phone=<number>` instead finds the one client with exactly that phone (ticket 14).
 */
export const ClientSearchQuerySchema = z.object({
  q: z.string().trim().max(CLIENT_SEARCH_MAX).default(''),
  phone: PhoneSchema.optional(),
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(CLIENT_PAGE_SIZE),
});
export type ClientSearchQuery = z.output<typeof ClientSearchQuerySchema>;

export const ClientListItemSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  isBlocked: z.boolean(),
  /** Bookings except cancelled ones. */
  visitCount: z.number().int(),
  /** Start of the latest past (non-cancelled) visit. */
  lastVisitAt: Instant.nullable(),
  /** Start of the next upcoming (non-cancelled) visit. */
  nextVisitAt: Instant.nullable(),
});
export type ClientListItem = z.infer<typeof ClientListItemSchema>;

export const ClientListSchema = z.object({
  items: z.array(ClientListItemSchema),
  /** More results after this page. */
  hasMore: z.boolean(),
});
export type ClientList = z.infer<typeof ClientListSchema>;

/** `GET /api/admin/clients/:id`: the client card. */
export const ClientCardSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  createdAt: Instant,
  block: z
    .object({
      blockedAt: Instant,
      reason: z.string(),
      /** Who blocked, if that user still exists. */
      blockedBy: z.string().nullable(),
    })
    .nullable(),
  /** Upcoming bookings that still hold a slot (shown when blocking). */
  upcomingCount: z.number().int(),
  bookings: z.array(
    z.object({
      id: z.uuid(),
      status: BookingStatusSchema,
      startsAt: Instant,
      endsAt: Instant,
      serviceNames: z.array(LocalizedName),
      online: z.boolean(),
    }),
  ),
  rejections: z.array(
    z.object({
      id: z.uuid(),
      reason: BookingRejectionReasonSchema,
      createdAt: Instant,
      requestedStartsAt: Instant,
      serviceName: LocalizedName.nullable(),
    }),
  ),
});
export type ClientCard = z.infer<typeof ClientCardSchema>;

/** How many bookings / rejections the card lists (newest first). */
export const CLIENT_CARD_HISTORY_MAX = 100;

/** `POST /api/admin/clients/:id/block`. */
export const ClientBlockInputSchema = z.object({
  reason: z.string().trim().min(1).max(BLOCK_REASON_MAX),
});
export type ClientBlockInput = z.infer<typeof ClientBlockInputSchema>;

/**
 * `PUT /api/admin/clients/:id` (ticket 14a): all three fields at once. An empty phone or email
 * clears it. A phone of another client → `409 PHONE_TAKEN` with `PhoneTakenDetails`.
 */
export const ClientUpdateSchema = z.object({
  name: z.string().trim().min(1).max(BOOKING_NAME_MAX),
  phone: OptionalPhoneSchema.default(''),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.union([z.literal(''), z.email().max(254)]))
    .default(''),
});
export type ClientUpdateInput = z.input<typeof ClientUpdateSchema>;
export type ClientUpdate = z.output<typeof ClientUpdateSchema>;
