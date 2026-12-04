import { eq } from 'drizzle-orm';

import type { Database } from '../db/db.module';
import { users } from '../db/schema';
import { unauthenticated } from './auth-errors';

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
export type UserRow = typeof users.$inferSelect;

/**
 * Runs `step` in a transaction that holds a lock of the user row; `user` is read under the lock.
 * Everything that issues or moves a session, or changes what a login depends on, runs here, so
 * parallel requests of one account take their turns (ADR-0004, ADR-0005). Take this lock first:
 * one order of locks, no deadlocks. Slow work (Argon2) belongs before it.
 */
export function withUserLock<T>(
  db: Database,
  userId: string,
  step: (tx: Tx, user: UserRow) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('no key update');
    if (!user) throw unauthenticated();
    return step(tx, user);
  });
}
