import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import type { HealthStatus } from '@selfbook/contracts';
import { Pool } from 'pg';

import { ENV, type Env } from '../config/env';
import { MailerService } from '../mailer/mailer.service';
import { BookingNotificationsService } from '../notifications/booking-notifications.service';
import { QueueService } from '../queue/queue.service';
import { isMigrationStateCurrent, latestJournalTimestamp } from '../db/migrations';

export type ModuleStatus = 'ok' | 'degraded' | 'down';

export interface SystemHealth {
  status: HealthStatus;
  modules: Record<string, ModuleStatus>;
}

const DB_CHECK_TIMEOUT_MS = 2_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms).unref(),
    ),
  ]);
}

/** Overall status: any `down` module → down; otherwise any `degraded` → degraded (spec §17). */
export function aggregateStatus(modules: Record<string, ModuleStatus>): HealthStatus {
  const values = Object.values(modules);
  if (values.includes('down')) return 'down';
  if (values.includes('degraded')) return 'degraded';
  return 'ok';
}

/**
 * The public `/health/system` probe (ticket 15b) must not be able to starve bookings of database
 * connections: it has its own tiny pool, PostgreSQL itself cancels a probe query after
 * `DB_CHECK_TIMEOUT_MS` (so a timed-out probe frees its connection), and concurrent calls share
 * one run.
 */
@Injectable()
export class HealthService implements OnApplicationShutdown {
  private readonly logger = new Logger(HealthService.name);
  private readonly journalLatest = latestJournalTimestamp();
  private readonly pool: Pool;
  private inFlight: Promise<SystemHealth> | null = null;

  constructor(
    @Inject(ENV) env: Env,
    private readonly mailer: MailerService,
    private readonly queue: QueueService,
    private readonly notifications: BookingNotificationsService,
  ) {
    this.pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: 2,
      connectionTimeoutMillis: DB_CHECK_TIMEOUT_MS,
      statement_timeout: DB_CHECK_TIMEOUT_MS,
    });
    this.pool.on('error', (err) => this.logger.warn(`Idle health connection lost: ${err.message}`));
  }

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }

  /** Concurrent callers (monitoring, Docker, retries) share one run of the checks. */
  system(): Promise<SystemHealth> {
    this.inFlight ??= this.runChecks().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async runChecks(): Promise<SystemHealth> {
    const [db, mailer] = await Promise.all([this.checkDb(), this.checkMailer()]);
    const modules: Record<string, ModuleStatus> = { db, mailer };
    return { status: aggregateStatus(modules), modules };
  }

  /**
   * Email can go out: SMTP configured and reachable (`verify()`, cached 5 min), the job queue
   * running, and no failed email jobs retained by the queue. Never `down`: bookings still work.
   */
  private async checkMailer(): Promise<ModuleStatus> {
    try {
      if (!this.mailer.isConfigured || !this.queue.isReady) return 'degraded';
      const [healthy, failed] = await Promise.all([
        withTimeout(this.mailer.isHealthy(), DB_CHECK_TIMEOUT_MS * 6),
        withTimeout(this.notifications.failedEmailJobs(), DB_CHECK_TIMEOUT_MS),
      ]);
      return healthy && failed === 0 ? 'ok' : 'degraded';
    } catch (err) {
      this.logger.warn(`Mailer check failed: ${err instanceof Error ? err.message : String(err)}`);
      return 'degraded';
    }
  }

  /** `SELECT 1` plus "all migrations applied". Either failing means the API cannot serve requests. */
  private async checkDb(): Promise<ModuleStatus> {
    try {
      await withTimeout(this.pool.query('SELECT 1'), DB_CHECK_TIMEOUT_MS);
      const applied = await withTimeout(this.latestAppliedMigration(), DB_CHECK_TIMEOUT_MS);
      if (!isMigrationStateCurrent(this.journalLatest, applied)) {
        this.logger.warn('Database has pending migrations');
        return 'down';
      }
      return 'ok';
    } catch (err) {
      this.logger.warn(
        `Database check failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      return 'down';
    }
  }

  private async latestAppliedMigration(): Promise<number | null> {
    const exists = await this.pool.query<{ exists: boolean }>(
      `SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS exists`,
    );
    if (!exists.rows[0]?.exists) return null;
    const res = await this.pool.query<{ created_at: string | null }>(
      'SELECT max(created_at) AS created_at FROM drizzle.__drizzle_migrations',
    );
    const value = res.rows[0]?.created_at;
    return value === null || value === undefined ? null : Number(value);
  }
}
