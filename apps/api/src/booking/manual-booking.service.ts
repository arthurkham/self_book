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
  type AdminCreateBooking,
  BookingErrorCode,
  type NeedsConfirmationDetails,
  type PhoneTakenDetails,
} from '@selfbook/contracts';
import { eq } from 'drizzle-orm';

import { CatalogService } from '../catalog/catalog.service';
import { DB, type Database } from '../db/db.module';
import { EXCLUSION_VIOLATION, pgErrorCode, UNIQUE_VIOLATION } from '../db/pg-errors';
import { bookingItems, bookings, clients } from '../db/schema';
import { BOOKING_CREATED, type BookingCreatedEvent } from '../queue/events';
import { QueueService } from '../queue/queue.service';
import { ScheduleService } from '../schedule/schedule.service';
import { AdminChecksService } from './admin-checks.service';
import { AdminBookingService } from './admin-booking.service';
import { newPublicId } from './booking.service';

const MINUTE_MS = 60_000;

const slotTaken = () =>
  new ConflictException({
    code: BookingErrorCode.SLOT_TAKEN,
    message: 'This time overlaps another booking',
  });

const phoneTaken = (client: { id: string; name: string }) =>
  new ConflictException({
    code: AdminBookingErrorCode.PHONE_TAKEN,
    message: 'This phone number belongs to another client',
    details: { client } satisfies PhoneTakenDetails,
  });

/** Thrown inside the transaction when a new client's phone turns out to be taken (race). */
class PhoneTakenInTx extends Error {}

/**
 * Bookings the admin creates from the calendar (spec §5, §6, ticket 14). Unlike guest
 * bookings: soft checks need confirmation instead of rejecting, blocked clients and the
 * per-phone limit do not apply, the booking is already acknowledged and emails are chosen
 * per booking. The `bookings_no_overlap` constraint still applies (`409 SLOT_TAKEN`).
 */
@Injectable()
export class ManualBookingService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly catalog: CatalogService,
    private readonly schedule: ScheduleService,
    private readonly checks: AdminChecksService,
    private readonly queue: QueueService,
    private readonly adminBookings: AdminBookingService,
  ) {}

  async create(input: AdminCreateBooking, userId: string, now = Date.now()): Promise<AdminBooking> {
    const service = await this.catalog.bookableService(input.serviceId, { includeHidden: true });
    const start = Date.parse(input.startsAt);
    const end = start + service.durationMin * MINUTE_MS;
    const blockedUntil = input.noBuffer ? end : end + service.bufferAfterMin * MINUTE_MS;

    if (input.status !== 'CONFIRMED' && start > now) {
      throw new BadRequestException({
        code: AdminBookingErrorCode.VISIT_NOT_STARTED,
        message: 'This status can be set once the visit has started',
      });
    }

    if (!input.acceptWarnings) {
      const warnings = await this.checks.warnings(start, end, blockedUntil, now);
      if (warnings.length > 0) {
        throw new ConflictException({
          code: AdminBookingErrorCode.NEEDS_CONFIRMATION,
          message: 'The booking needs confirmation',
          details: { warnings } satisfies NeedsConfirmationDetails,
        });
      }
    }

    const clientInput = input.client;
    const newClient = clientInput.kind === 'new' ? clientInput : null;
    if (newClient?.phone) await this.assertPhoneFree(newClient.phone);

    const masterProfileId = await this.schedule.requireMasterProfileId();
    let bookingId: string;
    try {
      bookingId = await this.db.transaction(async (tx) => {
        let client: { id: string; name: string; email: string | null };
        if (clientInput.kind === 'new') {
          const [inserted] = await tx
            .insert(clients)
            .values({
              name: clientInput.name,
              phone: clientInput.phone || null,
              email: clientInput.email || null,
            })
            .onConflictDoNothing({ target: clients.phone })
            .returning({ id: clients.id, name: clients.name, email: clients.email });
          if (!inserted) throw new PhoneTakenInTx();
          client = inserted;
        } else {
          const [existing] = await tx
            .select({ id: clients.id, name: clients.name, email: clients.email })
            .from(clients)
            .where(eq(clients.id, clientInput.id))
            .limit(1);
          if (!existing) {
            throw new NotFoundException({
              code: AdminBookingErrorCode.CLIENT_NOT_FOUND,
              message: 'Client not found',
            });
          }
          client = existing;
        }

        const [booking] = await tx
          .insert(bookings)
          .values({
            publicId: newPublicId(),
            masterProfileId,
            clientId: client.id,
            createdByUserId: userId,
            clientName: client.name,
            clientEmail: client.email,
            startsAt: new Date(start),
            endsAt: new Date(end),
            blockedUntil: new Date(blockedUntil),
            status: input.status,
            // The admin made it, so it is never "new" in the badge (spec §5.5).
            acknowledgedAt: new Date(now),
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

        const event: BookingCreatedEvent = {
          bookingId: booking!.id,
          notifyMaster: false,
          notifyGuest: input.notifyClient && client.email !== null,
        };
        await this.queue.publishInTransaction(tx, BOOKING_CREATED, event);
        return booking!.id;
      });
    } catch (err) {
      if (pgErrorCode(err) === EXCLUSION_VIOLATION) throw slotTaken();
      if (
        newClient?.phone &&
        (err instanceof PhoneTakenInTx || pgErrorCode(err) === UNIQUE_VIOLATION)
      ) {
        await this.assertPhoneFree(newClient.phone);
      }
      throw err;
    }
    return this.adminBookings.get(bookingId);
  }

  /** `409 PHONE_TAKEN` (with the owner) when another client already has the phone. */
  private async assertPhoneFree(phone: string): Promise<void> {
    const [owner] = await this.db
      .select({ id: clients.id, name: clients.name })
      .from(clients)
      .where(eq(clients.phone, phone))
      .limit(1);
    if (owner) throw phoneTaken(owner);
  }
}
