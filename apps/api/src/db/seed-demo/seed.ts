import { asc, count, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { SalonSettingsSchema } from '@selfbook/contracts';

import { BootstrapAdminService } from '../../auth/bootstrap-admin.service';
import { PasswordService } from '../../auth/password.service';
import { newPublicId } from '../../booking/booking.service';
import { addDays, localToday, localToEpoch } from '../../booking/slots';
import type { Env } from '../../config/env';
import { FieldEncryption } from '../../crypto/field-encryption';
import { weekdayOf } from '../../schedule/working-hours';
import type { Database } from '../db.module';
import * as schema from '../schema';
import {
  bookingItems,
  bookingRejections,
  bookings,
  clients,
  daysOff,
  masterProfiles,
  salonSettings,
  scheduleIntervals,
  serviceCategories,
  services,
  timeBlocks,
  users,
} from '../schema';
import {
  BLOCK_REASON,
  BLOCKED_CLIENT,
  CANCEL_REASONS,
  COMMENTS,
  DEMO_CATEGORIES,
  DEMO_CLIENTS,
  DEMO_HOURS,
  DEMO_SALON,
  DEMO_SERVICES,
} from './data';
import { planBookings } from './plan';

const DAY = 24 * 60 * 60_000;
const TIMEZONE = 'Europe/Warsaw';
/** Privacy policy version recorded for demo online bookings. */
const DEMO_POLICY_VERSION = 'de0000000000';

export class DemoDataPresentError extends Error {
  constructor() {
    super(
      'The database already contains services, clients or bookings. ' +
        'Run `pnpm seed:demo --reset` to replace them with demo data (the admin account is kept).',
    );
  }
}

/** Deletes business data, keeps users, sessions and the master profile. */
async function wipe(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(bookingRejections);
    await tx.delete(bookings); // booking_items cascade
    await tx.delete(clients);
    await tx.delete(services);
    await tx.delete(serviceCategories);
    await tx.delete(timeBlocks);
    await tx.delete(daysOff);
  });
}

export async function runSeedDemo(
  env: Env,
  options: { reset: boolean; now?: number },
): Promise<string> {
  const now = options.now ?? Date.now();
  const pool = new Pool({ connectionString: env.DATABASE_URL, max: 2 });
  const db = drizzle(pool, { schema });
  try {
    // The admin and master profile come from BOOTSTRAP_ADMIN_* exactly as on API start.
    await new BootstrapAdminService(env, db, new PasswordService(), new FieldEncryption(env)).run();
    const [master] = await db
      .select({ id: masterProfiles.id, userId: masterProfiles.userId })
      .from(masterProfiles)
      .orderBy(asc(masterProfiles.createdAt))
      .limit(1);
    if (!master) {
      throw new Error(
        'No admin account: set BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD in .env',
      );
    }

    const [{ n } = { n: 0 }] = await db
      .select({ n: count() })
      .from(services)
      .unionAll(db.select({ n: count() }).from(clients))
      .unionAll(db.select({ n: count() }).from(bookings))
      .then((rows) => [{ n: rows.reduce((s, r) => s + r.n, 0) }]);
    if (n > 0 && !options.reset) throw new DemoDataPresentError();
    if (options.reset) await wipe(db);

    const today = localToday(now, TIMEZONE);
    const weekStart = addDays(today, -((weekdayOf(today) + 6) % 7));
    const at = (date: string, time: string) => localToEpoch(date, time, TIMEZONE);
    const dayOff = addDays(weekStart, 23); // Wednesday in two weeks
    const blockList = [
      {
        start: at(addDays(weekStart, 9), '13:00'),
        end: at(addDays(weekStart, 9), '15:00'),
        comment: 'Szkolenie — nowe techniki stylizacji',
      },
      {
        start: at(addDays(weekStart, 4), '12:30'),
        end: at(addDays(weekStart, 4), '13:00'),
        comment: 'Przerwa',
      },
    ];
    const plan = planBookings({
      weekStart,
      now,
      timeZone: TIMEZONE,
      hours: DEMO_HOURS,
      services: DEMO_SERVICES,
      clientCount: DEMO_CLIENTS.length,
      noShowClient: BLOCKED_CLIENT,
      daysOff: [dayOff],
      blocks: blockList,
    });

    await db.transaction(async (tx) => {
      // A reset starts from the demo profile and the defaults: settings changed during a showing
      // (booking rules, languages, notifications) do not survive it. A first seed keeps what an
      // installation already set.
      const current = options.reset
        ? []
        : await tx.select({ data: salonSettings.data }).from(salonSettings).limit(1);
      const settings = SalonSettingsSchema.parse({
        ...(current[0]?.data as object | undefined),
        ...DEMO_SALON,
        timezone: TIMEZONE,
        currency: 'PLN',
      });
      await tx
        .insert(salonSettings)
        .values({ id: 1, data: settings, updatedByUserId: master.userId })
        .onConflictDoUpdate({
          target: salonSettings.id,
          set: { data: settings, updatedAt: new Date() },
        });

      await tx.delete(scheduleIntervals).where(eq(scheduleIntervals.masterProfileId, master.id));
      await tx.insert(scheduleIntervals).values(
        Object.entries(DEMO_HOURS).map(([weekday, h]) => ({
          masterProfileId: master.id,
          weekday: Number(weekday),
          startTime: h.start,
          endTime: h.end,
        })),
      );
      await tx.insert(daysOff).values({ masterProfileId: master.id, date: dayOff });
      await tx.insert(timeBlocks).values(
        blockList.map((b) => ({
          masterProfileId: master.id,
          startsAt: new Date(b.start),
          endsAt: new Date(b.end),
          comment: b.comment,
          createdByUserId: master.userId,
        })),
      );

      const categories = await tx
        .insert(serviceCategories)
        .values(DEMO_CATEGORIES.map((name, i) => ({ name, sortOrder: i })))
        .returning({ id: serviceCategories.id });
      const serviceRows = await tx
        .insert(services)
        .values(
          DEMO_SERVICES.map((s, i) => ({
            categoryId: categories[s.category]!.id,
            name: s.name,
            description: s.description,
            durationMin: s.durationMin,
            bufferAfterMin: s.bufferAfterMin,
            priceType: s.priceType,
            priceMinor: s.priceMinor,
            sortOrder: i,
          })),
        )
        .returning({ id: services.id });

      const clientRows = await tx
        .insert(clients)
        .values(
          DEMO_CLIENTS.map((c, i) =>
            i === BLOCKED_CLIENT
              ? {
                  ...c,
                  isBlocked: true,
                  blockedAt: new Date(now - 10 * DAY),
                  blockedReason: BLOCK_REASON,
                  blockedByUserId: master.userId,
                }
              : c,
          ),
        )
        .returning({ id: clients.id });

      for (const b of plan) {
        const service = DEMO_SERVICES[b.service]!;
        const client = DEMO_CLIENTS[b.client]!;
        const [row] = await tx
          .insert(bookings)
          .values({
            publicId: newPublicId(),
            masterProfileId: master.id,
            clientId: clientRows[b.client]!.id,
            createdByUserId: b.online ? null : master.userId,
            clientName: client.name,
            clientEmail: client.email,
            startsAt: new Date(b.startsAt),
            endsAt: new Date(b.endsAt),
            blockedUntil: new Date(b.blockedUntil),
            status: b.status,
            acknowledgedAt: b.acknowledged
              ? new Date(Math.min(now, b.createdAt + 3_600_000))
              : null,
            cancelledAt: b.cancelledAt === null ? null : new Date(b.cancelledAt),
            cancelledByUserId: b.cancelledAt === null ? null : master.userId,
            cancelReason:
              b.cancelReasonIndex === null ? null : CANCEL_REASONS[b.cancelReasonIndex] || null,
            privacyAcceptedAt: b.online ? new Date(b.createdAt) : null,
            privacyPolicyVersion: b.online ? DEMO_POLICY_VERSION : null,
            comment: b.commentIndex === null ? '' : COMMENTS[b.commentIndex]!,
            createdAt: new Date(b.createdAt),
          })
          .returning({ id: bookings.id });
        await tx.insert(bookingItems).values({
          bookingId: row!.id,
          serviceId: serviceRows[b.service]!.id,
          serviceName: service.name,
          durationMin: service.durationMin,
          priceType: service.priceType,
          priceMinor: service.priceMinor,
        });
      }

      // Refused online attempts, shown on the client cards.
      const limited = plan.find((b) => b.startsAt > now && b.status === 'CONFIRMED')?.client ?? 0;
      await tx.insert(bookingRejections).values([
        {
          clientId: clientRows[BLOCKED_CLIENT]!.id,
          reason: 'BLOCKED',
          serviceId: serviceRows[1]!.id,
          requestedStartsAt: new Date(at(addDays(weekStart, 10), '10:00')),
          createdAt: new Date(now - 2 * DAY),
        },
        {
          clientId: clientRows[limited]!.id,
          reason: 'PHONE_LIMIT',
          serviceId: serviceRows[0]!.id,
          requestedStartsAt: new Date(at(addDays(weekStart, 12), '11:00')),
          createdAt: new Date(now - DAY),
        },
      ]);
    });

    const [admin] = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, master.userId));
    const byStatus = plan.reduce<Record<string, number>>((acc, b) => {
      acc[b.status] = (acc[b.status] ?? 0) + 1;
      return acc;
    }, {});
    return [
      `Demo data ready: ${DEMO_SERVICES.length} services, ${DEMO_CLIENTS.length} clients, ${plan.length} bookings`,
      `  by status: ${Object.entries(byStatus)
        .map(([s, c]) => `${s} ${c}`)
        .join(', ')}`,
      `  admin: ${admin?.email ?? '?'} (password from BOOTSTRAP_ADMIN_PASSWORD on first creation)`,
    ].join('\n');
  } finally {
    await pool.end();
  }
}
