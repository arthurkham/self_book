import { desc, eq, sql } from 'drizzle-orm';

import { recoveryCodes, users } from '../db/schema';
import type { Db } from './session.service';
import type { UserRow } from './user-lock';

/** The user's current set of recovery codes (a new set replaces the previous one). */
export interface CodeSet {
  batchId: string;
  unused: number;
  /**
   * False when a renewal is owed and the set is older than it: such a set cannot finish the
   * renewal (ADR-0005). True when no renewal is owed.
   */
  renews: boolean;
}

/**
 * Reads the current set. The comparison with the renewal time runs in SQL: both are `timestamptz`
 * with microseconds, which a JavaScript `Date` would cut to milliseconds.
 */
export async function currentCodeSet(db: Db, userId: string): Promise<CodeSet | null> {
  const [row] = await db
    .select({
      batchId: recoveryCodes.batchId,
      unused: sql<number>`count(*) filter (where ${recoveryCodes.usedAt} is null)::int`,
      renews: sql<boolean>`bool_and(${users.recoveryCodesRenewalRequiredAt} is null
        or ${recoveryCodes.createdAt} > ${users.recoveryCodesRenewalRequiredAt})`,
    })
    .from(recoveryCodes)
    .innerJoin(users, eq(users.id, recoveryCodes.userId))
    .where(eq(recoveryCodes.userId, userId))
    .groupBy(recoveryCodes.batchId)
    .orderBy(desc(sql`max(${recoveryCodes.createdAt})`))
    .limit(1);
  return row ?? null;
}

/**
 * Whether a login may skip the `RECOVERY_CODES` step: no renewal is owed, and the codes were
 * waived (pre-configured local admin) or the current set is the confirmed one.
 */
export async function recoveryCodesDone(user: UserRow, db: Db): Promise<boolean> {
  if (user.recoveryCodesRenewalRequiredAt) return false;
  if (user.recoveryCodesWaivedAt) return true;
  if (!user.recoveryCodesConfirmedBatchId) return false;
  return (await currentCodeSet(db, user.id))?.batchId === user.recoveryCodesConfirmedBatchId;
}

/** Unused codes of the current set; null when no set was ever issued (codes waived). */
export async function recoveryCodesLeft(user: UserRow, db: Db): Promise<number | null> {
  const set = await currentCodeSet(db, user.id);
  if (!set) return user.recoveryCodesWaivedAt ? null : 0;
  return set.unused;
}

/**
 * The moment a renewal of the recovery codes becomes owed, taken when the statement runs with the
 * user lock held. A set is compared against it by its own `created_at`, taken the same way: the
 * order of those marks must be the order of the changes, which the lock decides. `now()` is the
 * start of the transaction and can predate a long wait for the lock, so a set issued after a
 * re-issue could look older than it.
 */
export function renewalClock() {
  return sql`clock_timestamp()`;
}
