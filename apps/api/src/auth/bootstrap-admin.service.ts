import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { ENV, type Env } from '../config/env';
import { DB, type Database } from '../db/db.module';
import { masterProfiles, scheduleIntervals, users } from '../db/schema';
import { describeError } from '../logging/safe-error';
import { defaultIntervalRows } from '../schedule/working-hours';
import { PasswordService } from './password.service';

const UNIQUE_VIOLATION = '23505';

export type BootstrapOutcome = 'created' | 'exists' | 'skipped';

/**
 * Creates the single SUPER_ADMIN, its master profile and default working hours from `BOOTSTRAP_ADMIN_*`
 * on startup, only if no SUPER_ADMIN exists yet (spec §2.2). Idempotent: once the
 * account exists, the secrets are ignored and never overwrite the password.
 */
@Injectable()
export class BootstrapAdminService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BootstrapAdminService.name);

  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(DB) private readonly db: Database,
    private readonly passwords: PasswordService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.run();
    } catch (err) {
      // Never block startup: health reports the database state, and the next start retries.
      this.logger.error(describeError('SUPER_ADMIN bootstrap failed', err));
    }
  }

  async run(): Promise<BootstrapOutcome> {
    const email = this.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
    const password = this.env.BOOTSTRAP_ADMIN_PASSWORD;
    if (!email || !password) return 'skipped';

    const existing = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.isSuperAdmin, true))
      .limit(1);
    if (existing.length > 0) return 'exists';

    const passwordHash = await this.passwords.hash(password);
    try {
      await this.db.transaction(async (tx) => {
        const [admin] = await tx
          .insert(users)
          .values({ email, passwordHash, isSuperAdmin: true, mustChangePassword: true })
          .returning({ id: users.id });
        const [profile] = await tx
          .insert(masterProfiles)
          .values({ userId: admin!.id })
          .returning({ id: masterProfiles.id });
        // A fresh installation starts with Mon–Fri 09:00–18:00 (spec §3).
        await tx.insert(scheduleIntervals).values(
          defaultIntervalRows().map((r) => ({
            masterProfileId: profile!.id,
            weekday: r.weekday,
            startTime: r.start,
            endTime: r.end,
          })),
        );
      });
    } catch (err) {
      // Another instance won the race; the partial unique index guarantees a single SUPER_ADMIN.
      if (isUniqueViolation(err)) return 'exists';
      throw err;
    }
    this.logger.log('SUPER_ADMIN bootstrapped with its master profile');
    return 'created';
  }
}

function isUniqueViolation(err: unknown): boolean {
  const code = (err as { code?: unknown; cause?: { code?: unknown } } | null)?.code;
  const causeCode = (err as { cause?: { code?: unknown } } | null)?.cause?.code;
  return code === UNIQUE_VIOLATION || causeCode === UNIQUE_VIOLATION;
}
