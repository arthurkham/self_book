import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import type { JobWithMetadata } from 'pg-boss';

import { AuditService } from '../audit/audit.service';
import { ENV, type Env } from '../config/env';
import { DB, type Database } from '../db/db.module';
import { users } from '../db/schema';
import { describeError } from '../logging/safe-error';
import { MailerService } from '../mailer/mailer.service';
import { SECURITY_ALERT, type SecurityAlertEvent } from '../queue/events';
import { QueueService } from '../queue/queue.service';
import { SalonSettingsService } from '../salon/salon-settings.service';
import { securityAlertEmail } from './security-alert-email';

export const SECURITY_ALERT_QUEUE = 'email.security-alert';

/**
 * Alerts are retried for about a day (ADR-0005): pauses double from `JOB_RETRY_DELAY_SECONDS`
 * (30 s) up to 120 times it (1 h); 30 retries then span roughly 24 hours.
 */
export const SECURITY_ALERT_RETRY_LIMIT = 30;
export const SECURITY_ALERT_MAX_DELAY_FACTOR = 120;

/**
 * At most one email of a kind per account in this time, counted from the last one SMTP accepted,
 * so alerts piled up during an outage do not arrive all at once (ADR-0005).
 */
export const SECURITY_ALERT_MIN_INTERVAL_MS: Partial<Record<SecurityAlertEvent['kind'], number>> = {
  LOGIN_SESSION_CLOSED: 15 * 60_000,
};

/** Alerts that also go to `SECURITY_ALERT_EMAIL`, when it is set (ADR-0005). */
export const ALERTS_FOR_SECURITY_CONTACT: ReadonlySet<SecurityAlertEvent['kind']> = new Set([
  'RECOVERY_CODE_LOGIN',
  'AUTHENTICATOR_REPLACED',
]);

/** The login email, plus `SECURITY_ALERT_EMAIL` for the alerts it receives (once, if the same). */
export function alertRecipients(
  kind: SecurityAlertEvent['kind'],
  loginEmail: string,
  securityContact: string | undefined,
): string[] {
  const contact = securityContact?.trim().toLowerCase();
  return contact && ALERTS_FOR_SECURITY_CONTACT.has(kind) && contact !== loginEmail
    ? [loginEmail, contact]
    : [loginEmail];
}

export interface SecurityAlertJob {
  data: SecurityAlertEvent;
  retryCount: number;
  retryLimit: number;
}

/**
 * Emails the account owner about a security event. Delivery problems never reach the action that
 * caused the alert; one that cannot be delivered is logged with the audit event id.
 */
@Injectable()
export class SecurityAlertNotificationsService implements OnModuleInit {
  private readonly logger = new Logger(SecurityAlertNotificationsService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(DB) private readonly db: Database,
    private readonly queue: QueueService,
    private readonly mailer: MailerService,
    private readonly salon: SalonSettingsService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    this.queue.register(async (boss) => {
      await boss.createQueue(SECURITY_ALERT_QUEUE, {
        retryLimit: SECURITY_ALERT_RETRY_LIMIT,
        retryDelay: this.env.JOB_RETRY_DELAY_SECONDS,
        retryBackoff: true,
        retryDelayMax: this.env.JOB_RETRY_DELAY_SECONDS * SECURITY_ALERT_MAX_DELAY_FACTOR,
      });
      await boss.subscribe(SECURITY_ALERT, SECURITY_ALERT_QUEUE);
      // One worker taking one job at a time: the check of the send interval cannot race itself.
      // No explicit type argument: `includeMetadata` must be inferred to type `retryCount`.
      await boss.work(
        SECURITY_ALERT_QUEUE,
        { pollingIntervalSeconds: this.env.JOB_POLL_SECONDS, includeMetadata: true },
        async (jobs: JobWithMetadata<SecurityAlertEvent>[]) => {
          for (const job of jobs) await this.deliver(job);
        },
      );
    });
  }

  /**
   * One attempt; throwing makes the queue retry. The queue stores what is thrown (`job.output`),
   * and SMTP errors name the recipient: the original is logged safely, a bare error is thrown.
   */
  async deliver(job: SecurityAlertJob): Promise<void> {
    const { eventId } = job.data;
    if (!this.mailer.isConfigured) {
      this.logger.error(`Security alert not delivered: SMTP is not configured (event ${eventId})`);
      return;
    }
    try {
      await this.send(job.data);
      return;
    } catch (err) {
      const outcome = job.retryCount >= job.retryLimit ? 'giving up' : 'will retry';
      const failure = `Security alert not delivered, ${outcome} (event ${eventId})`;
      // SMTP replies name the recipient: class and codes only.
      this.logger.error(describeError(failure, err, { frames: false }));
    }
    // Thrown outside the `catch` on purpose: a `cause` would be stored with the job too.
    throw new Error(`Security alert not delivered (event ${eventId})`);
  }

  private async send(event: SecurityAlertEvent): Promise<void> {
    const [user] = await this.db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, event.userId))
      .limit(1);
    if (!user) {
      this.logger.warn(`Security alert skipped: no such account (event ${event.eventId})`);
      return;
    }
    const interval = SECURITY_ALERT_MIN_INTERVAL_MS[event.kind];
    if (interval && (await this.audit.alertSentWithin(event.userId, event.kind, interval))) {
      this.logger.log(`Security alert skipped: one was sent recently (event ${event.eventId})`);
      return;
    }
    const email = securityAlertEmail(event, await this.salon.get(), this.env.APP_ORIGIN);
    // One message for all recipients, accepted or refused as a whole: a retry never emails one
    // of them twice while another got nothing.
    const to = alertRecipients(event.kind, user.email, this.env.SECURITY_ALERT_EMAIL).join(', ');
    await this.mailer.send({ to, ...email });
    this.logger.log(`Security alert sent (event ${event.eventId})`);
    // After the send, and never failing the job: a retry would email the same alert again. If this
    // write fails, the limit does not know about the email (ADR-0005: best effort then).
    await this.audit.recordAlone({
      type: 'auth.security_alert.sent',
      userId: event.userId,
      meta: { ip: null, userAgent: null },
      target: { type: 'audit_log', id: event.eventId },
      details: { kind: event.kind },
    });
  }
}
