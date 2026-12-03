import { randomBytes } from 'node:crypto';

import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  BookingErrorCode,
  type BookingRejectionReason,
  type CreateBookingRequest,
  type CreateBookingResponse,
  type PublicBooking,
} from '@selfbook/contracts';
import { and, asc, count, eq, gt, inArray, sql } from 'drizzle-orm';

import { CatalogService } from '../catalog/catalog.service';
import { DB, type Database } from '../db/db.module';
import { EXCLUSION_VIOLATION, pgErrorCode } from '../db/pg-errors';
import { bookingItems, bookingRejections, bookings, clients } from '../db/schema';
import { describeError } from '../logging/safe-error';
import { BOOKING_CREATED, type BookingCreatedEvent } from '../queue/events';
import { QueueService } from '../queue/queue.service';
import { SalonSettingsService } from '../salon/salon-settings.service';
import { ScheduleService } from '../schedule/schedule.service';
import { BookingAvailabilityService } from './booking-availability.service';
import { BookingIpLimiter } from './booking-ip-limiter';
import { epochToLocalDate } from './slots';

const MINUTE_MS = 60_000;

/** Kept here for existing imports; the helper lives in `db/pg-errors`. */
export { pgErrorCode } from '../db/pg-errors';

/** 128 random bits as base64url (22 characters). */
export function newPublicId(): string {
  return randomBytes(16).toString('base64url');
}

/** One neutral answer for every anti-spam refusal (spec §8). */
const notAllowed = () =>
  new ForbiddenException({
    code: BookingErrorCode.BOOKING_NOT_ALLOWED,
    message: 'We cannot accept this booking online; please call the salon',
  });

const tooManyBookings = () =>
  new HttpException(
    {
      code: BookingErrorCode.TOO_MANY_BOOKINGS,
      message: 'Too many bookings from this address; please try later or call the salon',
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );

/** Thrown inside the booking transaction to roll it back and record why. */
class BookingRejected extends Error {
  constructor(
    readonly reason: BookingRejectionReason,
    readonly clientId: string,
  ) {
    super(reason);
  }
}

/** Bookings that hold a future slot count towards the per-phone limit. */
const ACTIVE_STATUSES = ['PENDING', 'CONFIRMED'] as const;

const slotTaken = () =>
  new ConflictException({
    code: BookingErrorCode.SLOT_TAKEN,
    message: 'This time is no longer available; please choose another one',
  });

/** Guest bookings (spec §5, §6, §7). */
@Injectable()
export class BookingService {
  private readonly logger = new Logger(BookingService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly catalog: CatalogService,
    private readonly salon: SalonSettingsService,
    private readonly schedule: ScheduleService,
    private readonly availability: BookingAvailabilityService,
    private readonly ipLimiter: BookingIpLimiter,
    private readonly queue: QueueService,
  ) {}

  /**
   * Books one service at a free slot. Anti-spam first (spec §8): honeypot, then at most
   * 5 successful bookings per IP per hour. Then:
   * 1. the slot engine re-checks the start time (working hours, lead time, horizon, time blocks,
   *    existing bookings) — a stale or invented time is `409 SLOT_TAKEN`;
   * 2. in one transaction: the client is upserted by phone, the booking is created as
   *    CONFIRMED with a snapshot of the service. The upsert locks the client row, so the
   *    blocked-client and per-phone checks that follow are serialized per phone. Refusals roll
   *    the transaction back, are recorded in `booking_rejections` and answer `403` neutrally.
   *    The `booking.created` event (emails) is enqueued in the same transaction;
   * 3. a concurrent booking of an overlapping time is rejected by the `bookings_no_overlap`
   *    constraint, also `409 SLOT_TAKEN`. The constraint is the real guarantee; step 1 only
   *    gives a precise answer for the common case.
   */
  async createGuestBooking(
    input: CreateBookingRequest,
    ip: string,
    now = Date.now(),
  ): Promise<CreateBookingResponse> {
    if (input.website !== '') {
      this.logger.warn('Booking rejected: honeypot');
      throw notAllowed();
    }
    const release = this.ipLimiter.reserve(ip);
    if (!release) {
      this.logger.warn('Booking rejected: IP limit');
      throw tooManyBookings();
    }
    try {
      return await this.book(input, now);
    } catch (err) {
      release();
      throw err;
    }
  }

  private async book(input: CreateBookingRequest, now: number): Promise<CreateBookingResponse> {
    const service = await this.catalog.bookableService(input.serviceId);
    const { timezone, antiSpam } = await this.salon.get();
    const start = Date.parse(input.startsAt);
    const date = epochToLocalDate(start, timezone);
    const { slots } = await this.availability.slots(service.id, date, now);
    if (!slots.some((s) => Date.parse(s.startsAt) === start)) throw slotTaken();

    const masterProfileId = await this.schedule.requireMasterProfileId();
    const startsAt = new Date(start);
    const endsAt = new Date(start + service.durationMin * MINUTE_MS);
    const blockedUntil = new Date(endsAt.getTime() + service.bufferAfterMin * MINUTE_MS);
    const publicId = newPublicId();

    try {
      await this.db.transaction(async (tx) => {
        const [client] = await tx
          .insert(clients)
          // The guest has not proven they own the phone (ticket 15b): the form never writes a
          // client card's email (not even a new card's, which could carry someone else's phone)
          // and never changes an existing card. What the guest typed lives on the booking only
          // (`client_name`, `client_email`); the card's email is set by the admin.
          .values({ phone: input.phone, name: input.name, email: null })
          // No-op update: returns (and locks) the existing card without changing it.
          .onConflictDoUpdate({ target: clients.phone, set: { phone: sql`${clients.phone}` } })
          .returning({ id: clients.id, isBlocked: clients.isBlocked });

        if (client!.isBlocked) throw new BookingRejected('BLOCKED', client!.id);
        const [{ n } = { n: 0 }] = await tx
          .select({ n: count() })
          .from(bookings)
          .where(
            and(
              eq(bookings.clientId, client!.id),
              inArray(bookings.status, ACTIVE_STATUSES),
              gt(bookings.startsAt, new Date(now)),
            ),
          );
        if (n >= antiSpam.maxActiveFutureBookingsPerPhone) {
          throw new BookingRejected('PHONE_LIMIT', client!.id);
        }

        const [booking] = await tx
          .insert(bookings)
          .values({
            publicId,
            masterProfileId,
            clientId: client!.id,
            createdByUserId: null,
            clientName: input.name,
            clientEmail: input.email || null,
            startsAt,
            endsAt,
            blockedUntil,
            status: 'CONFIRMED',
            privacyAcceptedAt: new Date(now),
            privacyPolicyVersion: input.privacyPolicyVersion,
            comment: input.comment,
          })
          .returning({ id: bookings.id });

        await tx.insert(bookingItems).values({
          bookingId: booking!.id,
          serviceId: service.id,
          serviceName: service.name,
          durationMin: service.durationMin,
          priceType: service.priceType,
          priceMinor: service.priceMinor,
        });

        // Notifications (spec §5.5): enqueued in this transaction, so they exist iff the booking does.
        const event: BookingCreatedEvent = { bookingId: booking!.id };
        await this.queue.publishInTransaction(tx, BOOKING_CREATED, event);
      });
    } catch (err) {
      if (err instanceof BookingRejected) {
        await this.recordRejection(err, service.id, startsAt);
        throw notAllowed();
      }
      if (pgErrorCode(err) === EXCLUSION_VIOLATION) throw slotTaken();
      throw err;
    }
    return { publicId };
  }

  /** Best effort: the guest gets the neutral answer even if recording fails. */
  private async recordRejection(
    rejection: BookingRejected,
    serviceId: string,
    requestedStartsAt: Date,
  ): Promise<void> {
    this.logger.warn(`Booking rejected: ${rejection.reason}`);
    try {
      await this.db.insert(bookingRejections).values({
        clientId: rejection.clientId,
        reason: rejection.reason,
        serviceId,
        requestedStartsAt,
      });
    } catch (err) {
      this.logger.error(describeError('Could not record a booking rejection', err));
    }
  }

  /** The guest confirmation page: no personal data of the guest. */
  async publicBooking(publicId: string): Promise<PublicBooking> {
    const [booking] = await this.db
      .select({
        id: bookings.id,
        status: bookings.status,
        version: bookings.version,
        startsAt: bookings.startsAt,
        endsAt: bookings.endsAt,
      })
      .from(bookings)
      .where(eq(bookings.publicId, publicId))
      .limit(1);
    if (!booking) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Booking not found' });

    const items = await this.db
      .select({
        serviceName: bookingItems.serviceName,
        durationMin: bookingItems.durationMin,
        priceType: bookingItems.priceType,
        priceMinor: bookingItems.priceMinor,
      })
      .from(bookingItems)
      .where(eq(bookingItems.bookingId, booking.id))
      .orderBy(asc(bookingItems.sortOrder), asc(bookingItems.createdAt));

    return {
      publicId,
      status: booking.status,
      version: booking.version,
      startsAt: booking.startsAt.toISOString(),
      endsAt: booking.endsAt.toISOString(),
      items,
    };
  }
}
