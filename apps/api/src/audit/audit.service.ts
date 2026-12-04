import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, eq, gt, inArray, lt, sql } from 'drizzle-orm';

import { DB, type Database } from '../db/db.module';
import { auditLogs } from '../db/schema';
import { describeError } from '../logging/safe-error';
import type { AlertRecipientRole, SecurityAlertEvent } from '../queue/events';
import type { AuditEntry } from './audit-events';

/** Events are kept this long after they happened (ADR-0005). */
export const AUDIT_RETENTION_MS = 90 * 24 * 60 * 60_000;

type AuditDb = Pick<Database, 'insert'>;

/** Writes, queries and expires `audit_logs`. Nothing reads them in the UI before R2. */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(@Inject(DB) private readonly db: Database) {}

  /** Writes an event. For a state change pass its transaction, so both commit or neither does. */
  async record(db: AuditDb, entry: AuditEntry): Promise<void> {
    await db.insert(auditLogs).values({
      id: entry.id,
      eventType: entry.type,
      userId: entry.userId,
      targetType: 'target' in entry ? entry.target.type : null,
      targetId: 'target' in entry ? entry.target.id : null,
      ip: entry.meta.ip,
      userAgent: entry.meta.userAgent,
      details: 'details' in entry ? entry.details : {},
    });
  }

  /**
   * Writes an event that comes with no state change (a refused login). A failed write is logged
   * and never changes the answer to the request.
   */
  async recordAlone(entry: AuditEntry): Promise<void> {
    try {
      await this.record(this.db, entry);
    } catch (err) {
      this.logger.error(describeError(`Security event ${entry.type} not written`, err));
    }
  }

  /** Whether an alert of this kind was emailed to the user within the last `withinMs`. */
  async alertSentWithin(
    userId: string,
    kind: SecurityAlertEvent['kind'],
    withinMs: number,
  ): Promise<boolean> {
    const rows = await this.db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.userId, userId),
          eq(auditLogs.eventType, 'auth.security_alert.sent'),
          gt(auditLogs.occurredAt, sql`now() - make_interval(secs => ${withinMs / 1_000})`),
          sql`${auditLogs.details} ->> 'kind' = ${kind}`,
        ),
      )
      .limit(1);
    return rows.length > 0;
  }

  /** The recipients an alert email was already accepted for (one audit row each). */
  async alertRecipientsDelivered(eventId: string): Promise<Set<AlertRecipientRole>> {
    const rows = await this.db
      .select({ recipient: sql<AlertRecipientRole>`${auditLogs.details} ->> 'recipient'` })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.eventType, 'auth.security_alert.sent'),
          eq(auditLogs.targetType, 'audit_log'),
          eq(auditLogs.targetId, eventId),
        ),
      );
    return new Set(rows.map((r) => r.recipient));
  }

  /** Deletes up to `limit` of the oldest events that happened before `cutoff`. */
  async deleteBefore(cutoff: Date, limit: number): Promise<number> {
    const oldest = this.db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(lt(auditLogs.occurredAt, cutoff))
      .orderBy(asc(auditLogs.occurredAt))
      .limit(limit);
    const deleted = await this.db
      .delete(auditLogs)
      .where(inArray(auditLogs.id, oldest))
      .returning({ id: auditLogs.id });
    return deleted.length;
  }
}
