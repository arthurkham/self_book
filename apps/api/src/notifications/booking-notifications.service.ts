import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';

import { ENV, type Env } from '../config/env';
import { DB, type Database } from '../db/db.module';
import { bookingItems, bookings, clients, masterProfiles, users } from '../db/schema';
import { MailerService } from '../mailer/mailer.service';
import {
  BOOKING_CREATED,
  BOOKING_RESCHEDULED,
  type BookingCreatedEvent,
  type BookingRescheduledEvent,
} from '../queue/events';
import { QueueService } from '../queue/queue.service';
import { SalonSettingsService } from '../salon/salon-settings.service';
import {
  type BookingEmailData,
  guestBookingEmail,
  masterBookingEmail,
  rescheduledBookingEmail,
} from './booking-emails';
import { SECURITY_ALERT_QUEUE } from './security-alert-notifications.service';

/** One queue per email, so a failing guest address never re-sends the master's email. */
export const BOOKING_EMAIL_QUEUES = {
  master: 'email.booking-created.master',
  guest: 'email.booking-created.guest',
} as const;

/** The client's "appointment moved" email (ticket 15). */
export const RESCHEDULE_EMAIL_QUEUE = 'email.booking-rescheduled.guest';

/** 5 attempts in total (spec §15): the first plus 4 retries with exponential backoff. */
export const EMAIL_RETRY_LIMIT = 4;

/**
 * Notifications module (spec §5.5): on `booking.created` emails the master (or the salon's
 * notification mailbox) and, if the guest left an email, the guest with an `.ics` attachment.
 * The event may switch either email off (admin-created bookings, ticket 14).
 * Failures are retried by the queue and never affect the booking itself.
 */
@Injectable()
export class BookingNotificationsService implements OnModuleInit {
  private readonly logger = new Logger(BookingNotificationsService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(DB) private readonly db: Database,
    private readonly queue: QueueService,
    private readonly mailer: MailerService,
    private readonly salon: SalonSettingsService,
  ) {}

  onModuleInit(): void {
    this.queue.register(async (boss) => {
      const handlers = {
        // Admin-created bookings (ticket 14) turn emails off per booking; missing flag = on.
        master: (data: BookingCreatedEvent) =>
          data.notifyMaster === false ? undefined : this.sendMasterEmail(data.bookingId),
        guest: (data: BookingCreatedEvent) =>
          data.notifyGuest === false ? undefined : this.sendGuestEmail(data.bookingId),
      };
      for (const [kind, name] of Object.entries(BOOKING_EMAIL_QUEUES)) {
        await boss.createQueue(name, {
          retryLimit: EMAIL_RETRY_LIMIT,
          retryDelay: this.env.JOB_RETRY_DELAY_SECONDS,
          retryBackoff: true,
        });
        await boss.subscribe(BOOKING_CREATED, name);
        await boss.work<BookingCreatedEvent>(
          name,
          { pollingIntervalSeconds: this.env.JOB_POLL_SECONDS },
          async (jobs) => {
            for (const job of jobs) await handlers[kind as keyof typeof handlers](job.data);
          },
        );
      }
      await boss.createQueue(RESCHEDULE_EMAIL_QUEUE, {
        retryLimit: EMAIL_RETRY_LIMIT,
        retryDelay: this.env.JOB_RETRY_DELAY_SECONDS,
        retryBackoff: true,
      });
      await boss.subscribe(BOOKING_RESCHEDULED, RESCHEDULE_EMAIL_QUEUE);
      await boss.work<BookingRescheduledEvent>(
        RESCHEDULE_EMAIL_QUEUE,
        { pollingIntervalSeconds: this.env.JOB_POLL_SECONDS },
        async (jobs) => {
          for (const job of jobs) {
            if (job.data.notifyGuest) await this.sendRescheduledEmail(job.data);
          }
        },
      );
    });
  }

  /** Failed email jobs still retained by the queue; health reports them (spec §17). */
  failedEmailJobs(): Promise<number> {
    return this.queue.failedJobCount([
      ...Object.values(BOOKING_EMAIL_QUEUES),
      RESCHEDULE_EMAIL_QUEUE,
      SECURITY_ALERT_QUEUE,
    ]);
  }

  async sendMasterEmail(bookingId: string): Promise<void> {
    const loaded = await this.load(bookingId);
    if (!loaded || this.isCancelled(loaded, 'master') || !this.canSend('master')) return;
    const { data, masterEmail } = loaded;
    const salon = await this.salon.get();
    const to = salon.notifications.separateEmail ? salon.notifications.email : masterEmail;
    if (!to) {
      this.logger.warn(`No recipient for the booking email to the master (booking ${bookingId})`);
      return;
    }
    await this.mailer.send({ to, ...masterBookingEmail(data, salon, this.env.APP_ORIGIN) });
    this.logger.log(`Booking email sent to the master (booking ${bookingId})`);
  }

  async sendGuestEmail(bookingId: string): Promise<void> {
    const loaded = await this.load(bookingId);
    if (!loaded?.data.clientEmail || this.isCancelled(loaded, 'guest') || !this.canSend('guest')) {
      return;
    }
    const { data } = loaded;
    const salon = await this.salon.get();
    const { ics, ...email } = guestBookingEmail(data, salon, this.env.APP_ORIGIN);
    await this.mailer.send({
      to: data.clientEmail!,
      replyTo: salon.email || undefined,
      ...email,
      attachments: [
        { filename: 'booking.ics', content: ics, contentType: 'text/calendar; charset=utf-8' },
      ],
    });
    this.logger.log(`Booking confirmation sent to the guest (booking ${bookingId})`);
  }

  async sendRescheduledEmail(event: BookingRescheduledEvent): Promise<void> {
    const loaded = await this.load(event.bookingId);
    if (!loaded?.data.clientEmail || this.isCancelled(loaded, 'reschedule')) return;
    if (event.version !== undefined && loaded.data.version !== event.version) {
      // Moved again meanwhile: that move's own event tells the client the current time.
      this.logger.log(`Reschedule email skipped: booking ${event.bookingId} changed again`);
      return;
    }
    if (!this.canSend('reschedule')) return;
    const { data } = loaded;
    const salon = await this.salon.get();
    const previous = {
      startsAt: new Date(event.previousStartsAt),
      endsAt: new Date(event.previousEndsAt),
    };
    const { ics, ...email } = rescheduledBookingEmail(data, previous, salon, this.env.APP_ORIGIN);
    await this.mailer.send({
      to: data.clientEmail!,
      replyTo: salon.email || undefined,
      ...email,
      attachments: [
        { filename: 'booking.ics', content: ics, contentType: 'text/calendar; charset=utf-8' },
      ],
    });
    this.logger.log(`Reschedule email sent to the client (booking ${event.bookingId})`);
  }

  /**
   * The job runs after the booking was saved, maybe much later (SMTP retries): a booking
   * cancelled meanwhile gets no confirmation with a live `.ics` (ticket 15b).
   */
  private isCancelled(loaded: { status: string }, kind: string): boolean {
    if (loaded.status !== 'CANCELLED') return false;
    this.logger.log(`Booking cancelled: ${kind} email skipped`);
    return true;
  }

  private canSend(kind: string): boolean {
    if (this.mailer.isConfigured) return true;
    this.logger.warn(`SMTP is not configured: ${kind} booking email skipped`);
    return false;
  }

  private async load(
    bookingId: string,
  ): Promise<{ data: BookingEmailData; masterEmail: string; status: string } | null> {
    const [row] = await this.db
      .select({
        status: bookings.status,
        publicId: bookings.publicId,
        version: bookings.version,
        startsAt: bookings.startsAt,
        endsAt: bookings.endsAt,
        clientName: bookings.clientName,
        comment: bookings.comment,
        clientPhone: clients.phone,
        // The booking's own snapshot, never the client card (ticket 15b).
        clientEmail: bookings.clientEmail,
        masterEmail: users.email,
      })
      .from(bookings)
      .innerJoin(clients, eq(clients.id, bookings.clientId))
      .innerJoin(masterProfiles, eq(masterProfiles.id, bookings.masterProfileId))
      .innerJoin(users, eq(users.id, masterProfiles.userId))
      .where(eq(bookings.id, bookingId))
      .limit(1);
    if (!row) {
      this.logger.warn(`Booking ${bookingId} not found: email skipped`);
      return null;
    }
    const items = await this.db
      .select({
        serviceName: bookingItems.serviceName,
        durationMin: bookingItems.durationMin,
        priceType: bookingItems.priceType,
        priceMinor: bookingItems.priceMinor,
      })
      .from(bookingItems)
      .where(eq(bookingItems.bookingId, bookingId))
      .orderBy(asc(bookingItems.sortOrder), asc(bookingItems.createdAt));
    const { masterEmail, status, ...rest } = row;
    return { data: { ...rest, items }, masterEmail, status };
  }
}
