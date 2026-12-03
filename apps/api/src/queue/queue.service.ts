import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { PgBoss } from 'pg-boss';

import { ENV, type Env } from '../config/env';
import { drizzleExecutor, type SqlRunner } from './drizzle-executor';

/** Called once pg-boss is running: create queues, subscribe them to events, start workers. */
export type QueueSetup = (boss: PgBoss) => Promise<void>;

const MAX_START_DELAY_MS = 30_000;

/**
 * The job queue (ADR-0001): pg-boss in its own `pgboss` schema of the application database.
 *
 * Startup waits up to `QUEUE_START_WAIT_SECONDS` for pg-boss (ticket 15b), so normally the API
 * only serves requests once events can be enqueued. If the queue is still not running then (the
 * database unreachable, pg-boss failing), the API starts anyway in a degraded mode and pg-boss
 * keeps retrying in the background (health reports it). Known gap of that mode: events of actions
 * made before the queue runs are not enqueued — the action still succeeds, the miss is logged
 * and those emails are not sent. Notifications must never block bookings.
 */
@Injectable()
export class QueueService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(QueueService.name);
  private readonly boss: PgBoss;
  private readonly setups: QueueSetup[] = [];
  private ready = false;
  private stopping = false;

  private readonly startWaitMs: number;

  constructor(@Inject(ENV) env: Env) {
    this.startWaitMs = env.QUEUE_START_WAIT_SECONDS * 1_000;
    this.boss = new PgBoss({ connectionString: env.DATABASE_URL, schema: 'pgboss', max: 4 });
    this.boss.on('error', (err) => this.logger.error(`pg-boss: ${err.message}`));
  }

  /** Modules register their queues and workers here (in `onModuleInit`). */
  register(setup: QueueSetup): void {
    this.setups.push(setup);
  }

  get isReady(): boolean {
    return this.ready;
  }

  /** Resolves when the queue runs, or after the start wait (then degraded; see above). */
  async onApplicationBootstrap(): Promise<void> {
    const started = this.startWithRetry();
    let timer: NodeJS.Timeout | undefined;
    const timedOut = await Promise.race([
      started.then(() => false),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(true), this.startWaitMs);
      }),
    ]);
    clearTimeout(timer);
    if (timedOut && !this.ready) {
      this.logger.error(
        `Job queue not running after ${this.startWaitMs / 1_000} s: serving degraded, events are ` +
          'not enqueued (emails not sent) until it starts',
      );
    }
  }

  async onApplicationShutdown(): Promise<void> {
    this.stopping = true;
    if (this.ready) {
      this.ready = false;
      await this.boss.stop({ graceful: true, timeout: 5_000 }).catch((err: unknown) => {
        this.logger.warn(`pg-boss stop failed: ${String(err)}`);
      });
    }
  }

  /**
   * Publishes an event inside the caller's transaction. Returns false (and logs) if the queue
   * is not running yet; the caller's transaction is never failed because of the queue.
   */
  async publishInTransaction(tx: SqlRunner, event: string, data: object): Promise<boolean> {
    if (!this.ready) {
      this.logger.error(`Queue not running: event ${event} was not enqueued`);
      return false;
    }
    await this.boss.publish(event, data, { db: drizzleExecutor(tx) });
    return true;
  }

  /** Failed jobs still retained for the given queues (rolling window of recent failures). */
  async failedJobCount(queues: string[]): Promise<number> {
    if (!this.ready) return 0;
    const results = await this.boss.getQueues(queues);
    return results.reduce((sum, q) => sum + q.failedCount, 0);
  }

  private async startWithRetry(): Promise<void> {
    for (let attempt = 0; !this.stopping; attempt++) {
      try {
        await this.boss.start();
        for (const setup of this.setups) await setup(this.boss);
        if (this.stopping) {
          await this.boss.stop({ graceful: false });
          return;
        }
        this.ready = true;
        this.logger.log('Job queue started');
        return;
      } catch (err) {
        const delay = Math.min(MAX_START_DELAY_MS, 1_000 * 2 ** attempt);
        this.logger.warn(`Job queue could not start (${String(err)}); retrying in ${delay} ms`);
        await this.boss.stop({ graceful: false }).catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, delay).unref());
      }
    }
  }
}
