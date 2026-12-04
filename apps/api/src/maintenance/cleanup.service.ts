import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { AUDIT_RETENTION_MS, AuditService } from '../audit/audit.service';
import { SessionService } from '../auth/session.service';
import { ENV, type Env } from '../config/env';
import { describeError } from '../logging/safe-error';
import { QueueService } from '../queue/queue.service';

export const CLEANUP_QUEUE = 'maintenance.cleanup';
/** Every hour, on the hour (UTC). */
export const CLEANUP_CRON = '0 * * * *';

/** Rows per delete and deletes of each kind per run: a backlog drains over a few hours. */
export const CLEANUP_LIMITS = { batchSize: 1_000, maxBatches: 20 } as const;

export interface CleanupResult {
  sessions: number;
  auditEvents: number;
}

/**
 * Deletes data that must not stay (ADR-0005): expired sessions (IP, User-Agent, draft TOTP
 * secrets) and audit events older than 90 days. The two are separate, so a backlog or a failure
 * of one does not hold back the other.
 */
@Injectable()
export class CleanupService implements OnModuleInit {
  private readonly logger = new Logger(CleanupService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly queue: QueueService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  onModuleInit(): void {
    this.queue.register(async (boss) => {
      // The next hourly run is the retry.
      await boss.createQueue(CLEANUP_QUEUE, { retryLimit: 0 });
      await boss.work(
        CLEANUP_QUEUE,
        { pollingIntervalSeconds: this.env.JOB_POLL_SECONDS },
        async () => {
          await this.run();
        },
      );
      await boss.schedule(CLEANUP_QUEUE, CLEANUP_CRON);
    });
  }

  async run(
    now: Date = new Date(),
    limits: { batchSize: number; maxBatches: number } = CLEANUP_LIMITS,
  ): Promise<CleanupResult> {
    const cutoff = new Date(now.getTime() - AUDIT_RETENTION_MS);
    const [sessions, auditEvents] = await Promise.allSettled([
      drain(limits, (limit) => this.sessions.deleteExpiredBatch(limit, now)),
      drain(limits, (limit) => this.audit.deleteBefore(cutoff, limit)),
    ]);
    for (const [kind, result] of Object.entries({ sessions, 'audit events': auditEvents })) {
      if (result.status === 'rejected') {
        this.logger.error(describeError(`Cleanup of ${kind} failed`, result.reason));
      }
    }
    if (sessions.status === 'rejected' || auditEvents.status === 'rejected') {
      throw new Error('Cleanup failed');
    }
    const result = { sessions: sessions.value, auditEvents: auditEvents.value };
    if (result.sessions > 0 || result.auditEvents > 0) {
      this.logger.log(`Cleanup: ${result.sessions} sessions, ${result.auditEvents} audit events`);
    }
    return result;
  }
}

/** Deletes batch after batch until one comes back short or the cap is reached. */
async function drain(
  { batchSize, maxBatches }: { batchSize: number; maxBatches: number },
  deleteBatch: (limit: number) => Promise<number>,
): Promise<number> {
  let total = 0;
  for (let i = 0; i < maxBatches; i++) {
    const deleted = await deleteBatch(batchSize);
    total += deleted;
    if (deleted < batchSize) break;
  }
  return total;
}
