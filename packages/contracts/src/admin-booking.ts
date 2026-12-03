import { z } from 'zod';

import {
  BOOKING_COMMENT_MAX,
  BOOKING_NAME_MAX,
  BookingPublicIdSchema,
  BookingStatusSchema,
  type BookingStatus,
} from './booking.js';
import { PriceTypeSchema } from './catalog.js';
import { OptionalPhoneSchema } from './phone.js';

// Bookings in the admin panel (spec §5.2, §9.1). Instants are UTC; the UI shows them in the
// salon timezone.

const Instant = z.iso.datetime({ offset: true });
const LocalizedName = z.object({ pl: z.string(), en: z.string() });
const DAY_MS = 24 * 60 * 60 * 1000;

/** The longest range one calendar request may load (a month view plus its edge weeks). */
export const ADMIN_BOOKING_RANGE_MAX_DAYS = 62;

/** `GET /api/admin/bookings?from&to[&includeCancelled=true]`: bookings overlapping [from, to). */
export const AdminBookingRangeQuerySchema = z
  .object({
    from: Instant,
    to: Instant,
    includeCancelled: z.stringbool().default(false),
  })
  .superRefine((v, ctx) => {
    const span = Date.parse(v.to) - Date.parse(v.from);
    if (span <= 0) ctx.addIssue({ code: 'custom', path: ['to'], message: 'Must be after from' });
    if (span > ADMIN_BOOKING_RANGE_MAX_DAYS * DAY_MS) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'Range too long' });
    }
  });
export type AdminBookingRangeQuery = z.output<typeof AdminBookingRangeQuerySchema>;

/** One booking in the calendar. */
export const AdminBookingListItemSchema = z.object({
  id: z.uuid(),
  status: BookingStatusSchema,
  startsAt: Instant,
  endsAt: Instant,
  /** End of the buffer after the service. */
  blockedUntil: Instant,
  clientName: z.string(),
  serviceNames: z.array(LocalizedName),
  /** Made by a guest on the landing (true) or by the admin (false). */
  online: z.boolean(),
  /** Not yet seen by the admin (badge, spec §5.5). */
  isNew: z.boolean(),
});
export type AdminBookingListItem = z.infer<typeof AdminBookingListItemSchema>;

export const AdminBookingListSchema = z.object({ items: z.array(AdminBookingListItemSchema) });
export type AdminBookingList = z.infer<typeof AdminBookingListSchema>;

/** `GET /api/admin/bookings/:id`: the booking card. */
export const AdminBookingSchema = z.object({
  id: z.uuid(),
  publicId: BookingPublicIdSchema,
  status: BookingStatusSchema,
  /** Optimistic locking: send back with every change (spec §5.4). */
  version: z.number().int(),
  startsAt: Instant,
  endsAt: Instant,
  blockedUntil: Instant,
  online: z.boolean(),
  createdAt: Instant,
  acknowledgedAt: Instant.nullable(),
  clientName: z.string(),
  /** Where this booking's emails go (snapshot); may differ from `client.email`. */
  clientEmail: z.string().nullable(),
  client: z.object({
    id: z.uuid(),
    /** The client's current name; `clientName` above is the snapshot at booking time. */
    name: z.string(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    isBlocked: z.boolean(),
  }),
  comment: z.string(),
  items: z.array(
    z.object({
      serviceName: LocalizedName,
      durationMin: z.number().int(),
      priceType: PriceTypeSchema,
      priceMinor: z.number().int().nullable(),
    }),
  ),
  cancelledAt: Instant.nullable(),
  cancelReason: z.string().nullable(),
});
export type AdminBooking = z.infer<typeof AdminBookingSchema>;

export const CANCEL_REASON_MAX = 500;

/** `POST /api/admin/bookings/:id/status`. */
export const BookingStatusChangeSchema = z.object({
  status: BookingStatusSchema,
  version: z.number().int().min(1),
  /** Optional note when cancelling; ignored for other statuses. */
  cancelReason: z.string().trim().max(CANCEL_REASON_MAX).default(''),
});
export type BookingStatusChangeInput = z.input<typeof BookingStatusChangeSchema>;
export type BookingStatusChange = z.output<typeof BookingStatusChangeSchema>;

/** `GET /api/admin/bookings/unacknowledged`: the badge and its list (newest first). */
export const UnacknowledgedBookingsSchema = z.object({
  count: z.number().int(),
  items: z.array(
    z.object({
      id: z.uuid(),
      startsAt: Instant,
      clientName: z.string(),
      serviceNames: z.array(LocalizedName),
      createdAt: Instant,
    }),
  ),
});
export type UnacknowledgedBookings = z.infer<typeof UnacknowledgedBookingsSchema>;

/** How many unacknowledged bookings the badge list shows. */
export const UNACKNOWLEDGED_LIST_MAX = 20;

export const AdminBookingErrorCode = {
  /** The booking changed since it was loaded (spec §5.4). */
  STALE_VERSION: 'STALE_VERSION',
  /** The status change is not allowed from the current status (spec §5.2). */
  INVALID_STATUS_CHANGE: 'INVALID_STATUS_CHANGE',
  /** COMPLETED / NO_SHOW only once the visit has started. */
  VISIT_NOT_STARTED: 'VISIT_NOT_STARTED',
  /** Soft checks failed; resend with `acceptWarnings: true` (spec §5.3). Details: `NeedsConfirmationDetails`. */
  NEEDS_CONFIRMATION: 'NEEDS_CONFIRMATION',
  /** The phone of a new client belongs to another client (spec §6). Details: `PhoneTakenDetails`. */
  PHONE_TAKEN: 'PHONE_TAKEN',
  /** The selected client does not exist (any more). */
  CLIENT_NOT_FOUND: 'CLIENT_NOT_FOUND',
  /** Moving: the visit has already started (ticket 15). */
  BOOKING_STARTED: 'BOOKING_STARTED',
  /** Moving: only PENDING / CONFIRMED bookings move (ticket 15). */
  BOOKING_NOT_MOVABLE: 'BOOKING_NOT_MOVABLE',
  /** Moving: the new time is in the past (ticket 15). */
  MOVE_TO_PAST: 'MOVE_TO_PAST',
} as const;

/**
 * Status changes the admin may make (spec §5.2). COMPLETED / NO_SHOW can be reverted to
 * CONFIRMED; CANCELLED is terminal.
 */
export const STATUS_TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['COMPLETED', 'NO_SHOW', 'CANCELLED'],
  COMPLETED: ['CONFIRMED'],
  NO_SHOW: ['CONFIRMED'],
  CANCELLED: [],
};

/** Statuses that describe what happened at the visit, so they need the visit to have started. */
const AFTER_START: readonly BookingStatus[] = ['COMPLETED', 'NO_SHOW'];

export type StatusChangeCheck = 'ok' | 'invalid' | 'notStarted';

/** Shared by the API (enforcement) and the booking card (which buttons to show). */
export function checkStatusChange(
  from: BookingStatus,
  to: BookingStatus,
  startsAt: string | Date,
  now: number = Date.now(),
): StatusChangeCheck {
  if (!STATUS_TRANSITIONS[from].includes(to)) return 'invalid';
  if (AFTER_START.includes(to) && new Date(startsAt).getTime() > now) return 'notStarted';
  return 'ok';
}

// ---------- Manual booking (ticket 14) ----------

/** Admin bookings start on a 5-minute grid. */
export const ADMIN_BOOKING_STEP_MIN = 5;

/**
 * Soft checks for admin bookings (spec §5.3): each needs the admin's confirmation, none is
 * enforced. Lead time, horizon, buffer past closing and the slot grid are not checked at all.
 */
export const AdminBookingWarningSchema = z.enum([
  /** The service (without buffer) is outside the working hours of its day. */
  'OUTSIDE_HOURS',
  /** The day is a day off or a non-working weekday. */
  'DAY_OFF',
  /** The booking (with buffer) overlaps a time block. */
  'TIME_BLOCK',
  /** The booking starts in the past. */
  'IN_PAST',
]);
export type AdminBookingWarning = z.infer<typeof AdminBookingWarningSchema>;

/** Details of `409 NEEDS_CONFIRMATION`. */
export const NeedsConfirmationDetailsSchema = z.object({
  warnings: z.array(AdminBookingWarningSchema).min(1),
});
export type NeedsConfirmationDetails = z.infer<typeof NeedsConfirmationDetailsSchema>;

/** Details of `409 PHONE_TAKEN`: the client who already has the phone. */
export const PhoneTakenDetailsSchema = z.object({
  client: z.object({ id: z.uuid(), name: z.string() }),
});
export type PhoneTakenDetails = z.infer<typeof PhoneTakenDetailsSchema>;

/** Statuses an admin booking can be created with; COMPLETED / NO_SHOW only in the past. */
export const AdminCreateStatusSchema = z.enum(['CONFIRMED', 'COMPLETED', 'NO_SHOW']);
export type AdminCreateStatus = z.infer<typeof AdminCreateStatusSchema>;

const OptionalEmail = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.union([z.literal(''), z.email().max(254)]))
  .default('');

/** The client of an admin booking: an existing one or a new one (phone and email optional). */
export const AdminBookingClientInputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('existing'), id: z.uuid() }),
  z.object({
    kind: z.literal('new'),
    name: z.string().trim().min(1).max(BOOKING_NAME_MAX),
    phone: OptionalPhoneSchema.default(''),
    email: OptionalEmail,
  }),
]);
export type AdminBookingClientInput = z.input<typeof AdminBookingClientInputSchema>;

/** An admin-chosen start: a UTC instant on the 5-minute grid. */
const AdminStart = Instant.refine(
  (v) => Date.parse(v) % (ADMIN_BOOKING_STEP_MIN * 60_000) === 0,
  `Must be on a ${ADMIN_BOOKING_STEP_MIN}-minute grid`,
);

/** `POST /api/admin/bookings`: the admin books one service for a client (ticket 14). */
export const AdminCreateBookingSchema = z.object({
  serviceId: z.uuid(),
  startsAt: AdminStart,
  client: AdminBookingClientInputSchema,
  /** Book without the service's buffer after the visit. */
  noBuffer: z.boolean().default(false),
  comment: z.string().trim().max(BOOKING_COMMENT_MAX).default(''),
  /** Send the confirmation email to the client (if the client has an email). */
  notifyClient: z.boolean().default(false),
  status: AdminCreateStatusSchema.default('CONFIRMED'),
  /** The admin confirmed every soft-check warning (spec §5.3). */
  acceptWarnings: z.boolean().default(false),
});
export type AdminCreateBookingInput = z.input<typeof AdminCreateBookingSchema>;
export type AdminCreateBooking = z.output<typeof AdminCreateBookingSchema>;

// ---------- Move (ticket 15) ----------

/** Statuses a booking can be moved in; it must also not have started yet. */
export const MOVABLE_STATUSES: readonly BookingStatus[] = ['PENDING', 'CONFIRMED'];

/** Shared by the API (enforcement) and the calendar / booking card (what to offer). */
export function canMove(
  status: BookingStatus,
  startsAt: string | Date,
  now: number = Date.now(),
): boolean {
  return MOVABLE_STATUSES.includes(status) && new Date(startsAt).getTime() > now;
}

/** `POST /api/admin/bookings/:id/move/preview`: what a move would do; changes nothing. */
export const MovePreviewRequestSchema = z.object({ startsAt: AdminStart });
export type MovePreviewRequest = z.infer<typeof MovePreviewRequestSchema>;

export const MovePreviewSchema = z.object({
  startsAt: Instant,
  endsAt: Instant,
  /** Soft checks the admin would have to confirm (`IN_PAST` never appears: moving to the past is refused). */
  warnings: z.array(AdminBookingWarningSchema),
  /** Another booking takes the time: the move would be refused. */
  slotTaken: z.boolean(),
});
export type MovePreview = z.infer<typeof MovePreviewSchema>;

/** `POST /api/admin/bookings/:id/move`: duration and buffer stay; returns the booking card. */
export const MoveBookingSchema = z.object({
  startsAt: AdminStart,
  /** Optimistic locking (spec §5.4). */
  version: z.number().int().min(1),
  /** Email the client the new time (if the client has an email). */
  notifyClient: z.boolean().default(false),
  acceptWarnings: z.boolean().default(false),
});
export type MoveBookingInput = z.input<typeof MoveBookingSchema>;
export type MoveBooking = z.output<typeof MoveBookingSchema>;
