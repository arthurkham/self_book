import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  AdminBookingErrorCode,
  type ClientCard,
  CLIENT_CARD_HISTORY_MAX,
  type ClientList,
  type ClientSearchQuery,
  type ClientUpdate,
  type PhoneTakenDetails,
} from '@selfbook/contracts';
import { and, asc, count, desc, eq, gt, inArray, ne, sql } from 'drizzle-orm';

import { AuditService } from '../audit/audit.service';
import type { RequestMeta } from '../common/request-meta';
import { DB, type Database } from '../db/db.module';
import { pgErrorCode, UNIQUE_VIOLATION } from '../db/pg-errors';
import { bookingItems, bookingRejections, bookings, clients, services, users } from '../db/schema';

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Client not found' });

/** Bookings whose name snapshot follows a rename: still active and not yet started. */
const SNAPSHOT_STATUSES = ['PENDING', 'CONFIRMED'] as const;

/** Escapes `%`, `_` and `\` so user input is matched literally by LIKE / ILIKE. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

const iso = (d: Date | string | null) => (d === null ? null : new Date(d).toISOString());

/**
 * Clients in the admin panel (spec §6, §8): search, client card with booking history and
 * rejected online attempts, block / unblock with a reason. Bookings stay owned by the
 * booking module; this module only reads them.
 */
@Injectable()
export class ClientsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  /**
   * Clients matching `q` by name (case-insensitive, anywhere in the name) or by phone digits
   * (`600100` finds `+48600100200`), A–Z. Empty `q` lists everyone. `phone` (E.164) instead
   * finds the client with exactly that phone through the unique index (ticket 14).
   */
  async search(query: ClientSearchQuery): Promise<ClientList> {
    const name = `%${escapeLike(query.q)}%`;
    const digits = query.q.replace(/\D/g, '');
    const filter = query.phone
      ? eq(clients.phone, query.phone)
      : query.q === ''
        ? sql`true`
        : digits.length >= 3
          ? sql`(${clients.name} ILIKE ${name} OR ${clients.phone} LIKE ${`%${digits}%`})`
          : sql`${clients.name} ILIKE ${name}`;
    const active = sql`${bookings.status} <> 'CANCELLED'`;
    const rows = await this.db
      .select({
        id: clients.id,
        name: clients.name,
        phone: clients.phone,
        email: clients.email,
        isBlocked: clients.isBlocked,
        visitCount: sql<number>`count(${bookings.id}) FILTER (WHERE ${active})`.mapWith(Number),
        lastVisitAt: sql<
          string | null
        >`max(${bookings.startsAt}) FILTER (WHERE ${active} AND ${bookings.startsAt} <= now())`,
        nextVisitAt: sql<
          string | null
        >`min(${bookings.startsAt}) FILTER (WHERE ${active} AND ${bookings.startsAt} > now())`,
      })
      .from(clients)
      .leftJoin(bookings, eq(bookings.clientId, clients.id))
      .where(filter)
      .groupBy(clients.id)
      .orderBy(sql`lower(${clients.name})`, asc(clients.id))
      .limit(query.limit + 1)
      .offset(query.offset);
    return {
      items: rows.slice(0, query.limit).map((r) => ({
        ...r,
        lastVisitAt: iso(r.lastVisitAt),
        nextVisitAt: iso(r.nextVisitAt),
      })),
      hasMore: rows.length > query.limit,
    };
  }

  async card(id: string, now = Date.now()): Promise<ClientCard> {
    const [row] = await this.db
      .select({ client: clients, blockedBy: users.email })
      .from(clients)
      .leftJoin(users, eq(users.id, clients.blockedByUserId))
      .where(eq(clients.id, id))
      .limit(1);
    if (!row) throw notFound();
    const c = row.client;

    const [history, [{ upcoming } = { upcoming: 0 }], rejections] = await Promise.all([
      this.db
        .select({
          id: bookings.id,
          status: bookings.status,
          startsAt: bookings.startsAt,
          endsAt: bookings.endsAt,
          createdByUserId: bookings.createdByUserId,
        })
        .from(bookings)
        .where(eq(bookings.clientId, id))
        .orderBy(desc(bookings.startsAt))
        .limit(CLIENT_CARD_HISTORY_MAX),
      this.db
        .select({ upcoming: count() })
        .from(bookings)
        .where(
          and(
            eq(bookings.clientId, id),
            ne(bookings.status, 'CANCELLED'),
            gt(bookings.startsAt, new Date(now)),
          ),
        ),
      this.db
        .select({
          id: bookingRejections.id,
          reason: bookingRejections.reason,
          createdAt: bookingRejections.createdAt,
          requestedStartsAt: bookingRejections.requestedStartsAt,
          serviceName: services.name,
        })
        .from(bookingRejections)
        .leftJoin(services, eq(services.id, bookingRejections.serviceId))
        .where(eq(bookingRejections.clientId, id))
        .orderBy(desc(bookingRejections.createdAt))
        .limit(CLIENT_CARD_HISTORY_MAX),
    ]);

    const names = new Map<string, { pl: string; en: string }[]>();
    if (history.length > 0) {
      const items = await this.db
        .select({ bookingId: bookingItems.bookingId, serviceName: bookingItems.serviceName })
        .from(bookingItems)
        .where(
          inArray(
            bookingItems.bookingId,
            history.map((b) => b.id),
          ),
        )
        .orderBy(asc(bookingItems.sortOrder), asc(bookingItems.createdAt));
      for (const i of items)
        names.set(i.bookingId, [...(names.get(i.bookingId) ?? []), i.serviceName]);
    }

    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      email: c.email,
      createdAt: c.createdAt.toISOString(),
      block:
        c.isBlocked && c.blockedAt && c.blockedReason
          ? {
              blockedAt: c.blockedAt.toISOString(),
              reason: c.blockedReason,
              blockedBy: row.blockedBy,
            }
          : null,
      upcomingCount: upcoming,
      bookings: history.map((b) => ({
        id: b.id,
        status: b.status,
        startsAt: b.startsAt.toISOString(),
        endsAt: b.endsAt.toISOString(),
        serviceNames: names.get(b.id) ?? [],
        online: b.createdByUserId === null,
      })),
      rejections: rejections.map((r) => ({
        id: r.id,
        reason: r.reason,
        createdAt: r.createdAt.toISOString(),
        requestedStartsAt: r.requestedStartsAt.toISOString(),
        serviceName: r.serviceName,
      })),
    };
  }

  /**
   * Edits name, phone and email (ticket 14a). A phone of another client is refused with
   * `409 PHONE_TAKEN` (client merge: R2). A rename or an email change also updates the name /
   * email snapshot of the client's future PENDING / CONFIRMED bookings; past and cancelled ones
   * keep theirs. An unchanged field leaves the snapshots alone (ticket 15b).
   */
  async update(id: string, input: ClientUpdate, now = Date.now()): Promise<ClientCard> {
    const phone = input.phone || null;
    if (phone) await this.assertPhoneFree(phone, id);
    try {
      await this.db.transaction(async (tx) => {
        const [before] = await tx
          .select({ name: clients.name, email: clients.email })
          .from(clients)
          .where(eq(clients.id, id))
          .for('update');
        if (!before) throw notFound();
        const email = input.email || null;
        await tx
          .update(clients)
          .set({ name: input.name, phone, email, updatedAt: new Date() })
          .where(eq(clients.id, id));
        const snapshot = {
          ...(before.name !== input.name && { clientName: input.name }),
          ...(before.email !== email && { clientEmail: email }),
        };
        if (Object.keys(snapshot).length > 0) {
          await tx
            .update(bookings)
            .set(snapshot)
            .where(
              and(
                eq(bookings.clientId, id),
                inArray(bookings.status, SNAPSHOT_STATUSES),
                gt(bookings.startsAt, new Date(now)),
              ),
            );
        }
      });
    } catch (err) {
      // Another client took the phone between the check and the update.
      if (phone && pgErrorCode(err) === UNIQUE_VIOLATION) await this.assertPhoneFree(phone, id);
      throw err;
    }
    return this.card(id, now);
  }

  /** `409 PHONE_TAKEN` (with the owner) when a client other than `selfId` has the phone. */
  private async assertPhoneFree(phone: string, selfId: string): Promise<void> {
    const [owner] = await this.db
      .select({ id: clients.id, name: clients.name })
      .from(clients)
      .where(and(eq(clients.phone, phone), ne(clients.id, selfId)))
      .limit(1);
    if (owner) {
      throw new ConflictException({
        code: AdminBookingErrorCode.PHONE_TAKEN,
        message: 'This phone number belongs to another client',
        details: { client: owner } satisfies PhoneTakenDetails,
      });
    }
  }

  /**
   * Blocks online booking for the client (spec §6, §8). Idempotent: blocking a blocked client
   * keeps the original date and reason. Upcoming bookings are not touched.
   */
  async block(id: string, reason: string, userId: string, meta: RequestMeta): Promise<ClientCard> {
    await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(clients)
        .set({
          isBlocked: true,
          blockedAt: new Date(),
          blockedReason: reason,
          blockedByUserId: userId,
        })
        .where(and(eq(clients.id, id), eq(clients.isBlocked, false)))
        .returning({ id: clients.id });
      if (updated.length === 0) return;
      // The reason stays on the client card; it never goes into the audit log.
      await this.audit.record(tx, {
        type: 'client.blocked',
        userId,
        meta,
        target: { type: 'client', id },
      });
    });
    return this.card(id);
  }

  /** Lifts the block and clears its date, reason and author. Idempotent. */
  async unblock(id: string, userId: string, meta: RequestMeta): Promise<ClientCard> {
    await this.db.transaction(async (tx) => {
      const updated = await tx
        .update(clients)
        .set({ isBlocked: false, blockedAt: null, blockedReason: null, blockedByUserId: null })
        .where(and(eq(clients.id, id), eq(clients.isBlocked, true)))
        .returning({ id: clients.id });
      if (updated.length === 0) return;
      await this.audit.record(tx, {
        type: 'client.unblocked',
        userId,
        meta,
        target: { type: 'client', id },
      });
    });
    return this.card(id);
  }
}
