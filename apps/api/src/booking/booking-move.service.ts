import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type AdminBooking,
  AdminBookingErrorCode,
  BookingErrorCode,
  type BookingStatus,
  MOVABLE_STATUSES,
  type MoveBooking,
  type MovePreview,
  type NeedsConfirmationDetails,
} from '@selfbook/contracts';
import { and, eq, gt, lt, ne, sql } from 'drizzle-orm';

import { DB, type Database } from '../db/db.module';
import { EXCLUSION_VIOLATION, pgErrorCode } from '../db/pg-errors';
import { bookings } from '../db/schema';
import { BOOKING_RESCHEDULED, type BookingRescheduledEvent } from '../queue/events';
import { QueueService } from '../queue/queue.service';
import { AdminChecksService } from './admin-checks.service';
import { AdminBookingService } from './admin-booking.service';

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Booking not found' });

const staleVersion = () =>
  new ConflictException({
    code: AdminBookingErrorCode.STALE_VERSION,
    message: 'The booking was changed in the meantime; reload and try again',
  });

const slotTaken = () =>
  new ConflictException({
    code: BookingErrorCode.SLOT_TAKEN,
    message: 'This time overlaps another booking',
  });

interface Current {
  status: BookingStatus;
  version: number;
  startsAt: Date;
  endsAt: Date;
  blockedUntil: Date;
  masterProfileId: string;
  clientEmail: string | null;
}

/** Where the booking would land: same duration and buffer, new start. */
function shifted(current: Current, start: number) {
  const delta = start - current.startsAt.getTime();
  return {
    start,
    end: current.endsAt.getTime() + delta,
    blockedUntil: current.blockedUntil.getTime() + delta,
  };
}

/**
 * Moving a booking (spec §5.3, §9.1, ticket 15): only PENDING / CONFIRMED bookings that have not
 * started, never into the past. Duration and buffer stay. Soft checks need confirmation like a
 * manual booking; the `bookings_no_overlap` constraint and optimistic locking still apply. The
 * client is emailed the new time through `booking.rescheduled` when the admin asks for it.
 */
@Injectable()
export class BookingMoveService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly checks: AdminChecksService,
    private readonly queue: QueueService,
    private readonly adminBookings: AdminBookingService,
  ) {}

  /** What the move would do: new times, warnings, whether another booking takes the time. */
  async preview(id: string, startsAt: string, now = Date.now()): Promise<MovePreview> {
    const current = await this.load(id);
    const next = shifted(current, Date.parse(startsAt));
    this.assertMovable(current, next.start, now);
    const [warnings, slotTaken] = await Promise.all([
      this.checks.warnings(next.start, next.end, next.blockedUntil, now),
      this.overlapsAnother(id, current.masterProfileId, next.start, next.blockedUntil),
    ]);
    return {
      startsAt: new Date(next.start).toISOString(),
      endsAt: new Date(next.end).toISOString(),
      warnings,
      slotTaken,
    };
  }

  async move(id: string, input: MoveBooking, now = Date.now()): Promise<AdminBooking> {
    const current = await this.load(id);
    if (current.version !== input.version) throw staleVersion();
    const next = shifted(current, Date.parse(input.startsAt));
    this.assertMovable(current, next.start, now);

    if (!input.acceptWarnings) {
      const warnings = await this.checks.warnings(next.start, next.end, next.blockedUntil, now);
      if (warnings.length > 0) {
        throw new ConflictException({
          code: AdminBookingErrorCode.NEEDS_CONFIRMATION,
          message: 'The move needs confirmation',
          details: { warnings } satisfies NeedsConfirmationDetails,
        });
      }
    }

    try {
      await this.db.transaction(async (tx) => {
        // Only the version the admin saw may be moved; a concurrent change loses the race here.
        const [updated] = await tx
          .update(bookings)
          .set({
            startsAt: new Date(next.start),
            endsAt: new Date(next.end),
            blockedUntil: new Date(next.blockedUntil),
            version: sql`${bookings.version} + 1`,
            acknowledgedAt: sql`coalesce(${bookings.acknowledgedAt}, now())`,
          })
          .where(and(eq(bookings.id, id), eq(bookings.version, input.version)))
          .returning({ id: bookings.id });
        if (!updated) throw staleVersion();

        const event: BookingRescheduledEvent = {
          bookingId: id,
          previousStartsAt: current.startsAt.toISOString(),
          previousEndsAt: current.endsAt.toISOString(),
          notifyGuest: input.notifyClient && current.clientEmail !== null,
          version: input.version + 1,
        };
        await this.queue.publishInTransaction(tx, BOOKING_RESCHEDULED, event);
      });
    } catch (err) {
      if (pgErrorCode(err) === EXCLUSION_VIOLATION) throw slotTaken();
      throw err;
    }
    return this.adminBookings.get(id);
  }

  private async load(id: string): Promise<Current> {
    const [row] = await this.db
      .select({
        status: bookings.status,
        version: bookings.version,
        startsAt: bookings.startsAt,
        endsAt: bookings.endsAt,
        blockedUntil: bookings.blockedUntil,
        masterProfileId: bookings.masterProfileId,
        clientEmail: bookings.clientEmail,
      })
      .from(bookings)
      .where(eq(bookings.id, id))
      .limit(1);
    if (!row) throw notFound();
    return row;
  }

  private assertMovable(current: Current, newStart: number, now: number): void {
    if (!MOVABLE_STATUSES.includes(current.status)) {
      throw new BadRequestException({
        code: AdminBookingErrorCode.BOOKING_NOT_MOVABLE,
        message: `A ${current.status} booking cannot be moved`,
      });
    }
    if (current.startsAt.getTime() <= now) {
      throw new BadRequestException({
        code: AdminBookingErrorCode.BOOKING_STARTED,
        message: 'The visit has already started',
      });
    }
    if (newStart <= now) {
      throw new BadRequestException({
        code: AdminBookingErrorCode.MOVE_TO_PAST,
        message: 'A booking cannot be moved into the past',
      });
    }
  }

  /** Another non-cancelled booking of the master overlaps [start, blockedUntil). */
  private async overlapsAnother(
    id: string,
    masterProfileId: string,
    start: number,
    blockedUntil: number,
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ id: bookings.id })
      .from(bookings)
      .where(
        and(
          eq(bookings.masterProfileId, masterProfileId),
          ne(bookings.id, id),
          ne(bookings.status, 'CANCELLED'),
          lt(bookings.startsAt, new Date(blockedUntil)),
          gt(bookings.blockedUntil, new Date(start)),
        ),
      )
      .limit(1);
    return !!row;
  }
}
