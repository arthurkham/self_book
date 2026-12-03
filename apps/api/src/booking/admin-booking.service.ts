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
  type AdminBookingList,
  type AdminBookingRangeQuery,
  type BookingStatusChange,
  checkStatusChange,
  UNACKNOWLEDGED_LIST_MAX,
  type UnacknowledgedBookings,
} from '@selfbook/contracts';
import { and, asc, count, desc, eq, gt, inArray, isNull, lt, ne, sql } from 'drizzle-orm';

import { DB, type Database } from '../db/db.module';
import { bookingItems, bookings, clients } from '../db/schema';

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Booking not found' });

type ItemRow = {
  bookingId: string;
  serviceName: { pl: string; en: string };
  durationMin: number;
  priceType: 'FIXED' | 'FROM' | 'ON_REQUEST';
  priceMinor: number | null;
};

/**
 * Bookings in the admin panel (spec §5.2, §5.5, §9.1): calendar list, booking card,
 * status changes with optimistic locking and the "new bookings" badge.
 */
@Injectable()
export class AdminBookingService {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Bookings whose [starts_at, blocked_until) overlaps [from, to), earliest first. */
  async list(query: AdminBookingRangeQuery): Promise<AdminBookingList> {
    const rows = await this.db
      .select({
        id: bookings.id,
        status: bookings.status,
        startsAt: bookings.startsAt,
        endsAt: bookings.endsAt,
        blockedUntil: bookings.blockedUntil,
        clientName: bookings.clientName,
        createdByUserId: bookings.createdByUserId,
        acknowledgedAt: bookings.acknowledgedAt,
      })
      .from(bookings)
      .where(
        and(
          lt(bookings.startsAt, new Date(query.to)),
          gt(bookings.blockedUntil, new Date(query.from)),
          query.includeCancelled ? undefined : ne(bookings.status, 'CANCELLED'),
        ),
      )
      .orderBy(asc(bookings.startsAt), asc(bookings.createdAt));
    const items = await this.itemsOf(rows.map((r) => r.id));
    return {
      items: rows.map((r) => ({
        id: r.id,
        status: r.status,
        startsAt: r.startsAt.toISOString(),
        endsAt: r.endsAt.toISOString(),
        blockedUntil: r.blockedUntil.toISOString(),
        clientName: r.clientName,
        serviceNames: (items.get(r.id) ?? []).map((i) => i.serviceName),
        online: r.createdByUserId === null,
        isNew: r.acknowledgedAt === null && r.status !== 'CANCELLED',
      })),
    };
  }

  async get(id: string): Promise<AdminBooking> {
    const [row] = await this.db
      .select({ booking: bookings, client: clients })
      .from(bookings)
      .innerJoin(clients, eq(clients.id, bookings.clientId))
      .where(eq(bookings.id, id))
      .limit(1);
    if (!row) throw notFound();
    const { booking: b, client: c } = row;
    const items = (await this.itemsOf([id])).get(id) ?? [];
    return {
      id: b.id,
      publicId: b.publicId,
      status: b.status,
      version: b.version,
      startsAt: b.startsAt.toISOString(),
      endsAt: b.endsAt.toISOString(),
      blockedUntil: b.blockedUntil.toISOString(),
      online: b.createdByUserId === null,
      createdAt: b.createdAt.toISOString(),
      acknowledgedAt: b.acknowledgedAt?.toISOString() ?? null,
      clientName: b.clientName,
      clientEmail: b.clientEmail,
      client: { id: c.id, name: c.name, phone: c.phone, email: c.email, isBlocked: c.isBlocked },
      comment: b.comment,
      items: items.map((i) => ({
        serviceName: i.serviceName,
        durationMin: i.durationMin,
        priceType: i.priceType,
        priceMinor: i.priceMinor,
      })),
      cancelledAt: b.cancelledAt?.toISOString() ?? null,
      cancelReason: b.cancelReason,
    };
  }

  /**
   * Changes the status (spec §5.2). `version` must match the stored one, otherwise
   * `409 STALE_VERSION`. Changing a booking also marks it as seen.
   */
  async changeStatus(
    id: string,
    input: BookingStatusChange,
    userId: string,
    now = Date.now(),
  ): Promise<AdminBooking> {
    await this.db.transaction(async (tx) => {
      const [current] = await tx
        .select({
          status: bookings.status,
          version: bookings.version,
          startsAt: bookings.startsAt,
        })
        .from(bookings)
        .where(eq(bookings.id, id))
        .for('update');
      if (!current) throw notFound();
      if (current.version !== input.version) {
        throw new ConflictException({
          code: AdminBookingErrorCode.STALE_VERSION,
          message: 'The booking was changed in the meantime; reload and try again',
        });
      }
      const check = checkStatusChange(current.status, input.status, current.startsAt, now);
      if (check === 'invalid') {
        throw new BadRequestException({
          code: AdminBookingErrorCode.INVALID_STATUS_CHANGE,
          message: `Cannot change status from ${current.status} to ${input.status}`,
        });
      }
      if (check === 'notStarted') {
        throw new BadRequestException({
          code: AdminBookingErrorCode.VISIT_NOT_STARTED,
          message: 'This status can be set once the visit has started',
        });
      }
      const cancelling = input.status === 'CANCELLED';
      await tx
        .update(bookings)
        .set({
          status: input.status,
          version: sql`${bookings.version} + 1`,
          acknowledgedAt: sql`coalesce(${bookings.acknowledgedAt}, now())`,
          ...(cancelling && {
            cancelledAt: new Date(now),
            cancelledByUserId: userId,
            cancelReason: input.cancelReason || null,
          }),
        })
        .where(eq(bookings.id, id));
    });
    return this.get(id);
  }

  /** Marks a booking as seen by the admin; idempotent. */
  async acknowledge(id: string): Promise<void> {
    const [row] = await this.db
      .update(bookings)
      .set({ acknowledgedAt: sql`coalesce(${bookings.acknowledgedAt}, now())` })
      .where(eq(bookings.id, id))
      .returning({ id: bookings.id });
    if (!row) throw notFound();
  }

  /** Not yet seen, non-cancelled bookings: count and the newest ones (spec §5.5). */
  async unacknowledged(): Promise<UnacknowledgedBookings> {
    const pending = and(isNull(bookings.acknowledgedAt), ne(bookings.status, 'CANCELLED'));
    const [[{ n } = { n: 0 }], rows] = await Promise.all([
      this.db.select({ n: count() }).from(bookings).where(pending),
      this.db
        .select({
          id: bookings.id,
          startsAt: bookings.startsAt,
          clientName: bookings.clientName,
          createdAt: bookings.createdAt,
        })
        .from(bookings)
        .where(pending)
        .orderBy(desc(bookings.createdAt))
        .limit(UNACKNOWLEDGED_LIST_MAX),
    ]);
    const items = await this.itemsOf(rows.map((r) => r.id));
    return {
      count: n,
      items: rows.map((r) => ({
        id: r.id,
        startsAt: r.startsAt.toISOString(),
        clientName: r.clientName,
        serviceNames: (items.get(r.id) ?? []).map((i) => i.serviceName),
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  /** Items of several bookings in one query, grouped by booking. */
  private async itemsOf(ids: string[]): Promise<Map<string, ItemRow[]>> {
    const map = new Map<string, ItemRow[]>();
    if (ids.length === 0) return map;
    const rows = await this.db
      .select({
        bookingId: bookingItems.bookingId,
        serviceName: bookingItems.serviceName,
        durationMin: bookingItems.durationMin,
        priceType: bookingItems.priceType,
        priceMinor: bookingItems.priceMinor,
      })
      .from(bookingItems)
      .where(inArray(bookingItems.bookingId, ids))
      .orderBy(asc(bookingItems.sortOrder), asc(bookingItems.createdAt));
    for (const r of rows) map.set(r.bookingId, [...(map.get(r.bookingId) ?? []), r]);
    return map;
  }
}
