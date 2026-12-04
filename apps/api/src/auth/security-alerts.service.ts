import { Injectable, Logger } from '@nestjs/common';

import type { Database } from '../db/db.module';
import { describeError } from '../logging/safe-error';
import { SECURITY_ALERT, type SecurityAlertEvent } from '../queue/events';
import { QueueService } from '../queue/queue.service';

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * Queues security alert emails (ADR-0005). The job commits with the protective action, but a
 * failing queue never fails that action: the miss is logged with the audit event id.
 */
@Injectable()
export class SecurityAlertsService {
  private readonly logger = new Logger(SecurityAlertsService.name);

  constructor(private readonly queue: QueueService) {}

  /** True when the alert is queued in `tx`. */
  async publish(tx: Tx, event: SecurityAlertEvent): Promise<boolean> {
    const notQueued = `Security alert not queued, it will not be sent (event ${event.eventId})`;
    try {
      // A savepoint: a failed insert into the queue must not abort the caller's transaction.
      const queued = await tx.transaction((savepoint) =>
        this.queue.publishInTransaction(savepoint, SECURITY_ALERT, event),
      );
      if (!queued) this.logger.error(notQueued);
      return queued;
    } catch (err) {
      this.logger.error(describeError(notQueued, err));
      return false;
    }
  }
}
