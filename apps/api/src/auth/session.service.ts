import { Inject, Injectable } from '@nestjs/common';
import type { LoginMethod, LoginStage } from '@selfbook/contracts';
import { and, eq, gt, inArray, lt, lte, ne, or } from 'drizzle-orm';

import { USER_AGENT_MAX } from '../common/request-meta';
import { DB, type Database } from '../db/db.module';
import { sessions, users } from '../db/schema';
import type { AuthContext } from './auth-context';
import { generateSessionToken, hashSessionToken } from './session-token';
import { CODE_SESSION_FAILURE_LIMIT } from './second-factor-limits';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Session lifetimes (spec §2.3). */
export const SESSION_IDLE_TIMEOUT_MS = 7 * DAY;
export const SESSION_ABSOLUTE_TIMEOUT_MS = 30 * DAY;
/** A session that is not `FULL` lives this long after the password check (ADR-0004). */
export const UNFINISHED_SESSION_MS = 15 * MINUTE;
/** `last_used_at` is written at most this often, to keep reads cheap. */
export const SESSION_TOUCH_INTERVAL_MS = MINUTE;

export interface IssuedSession {
  token: string;
  expiresAt: Date;
}

export interface SessionMeta {
  userAgent?: string | null | undefined;
  ip?: string | null | undefined;
}

/** A database handle or an open transaction. */
export type Db = Pick<Database, 'insert' | 'delete' | 'update' | 'select'>;

export type UnfinishedStage = Exclude<LoginStage, 'FULL'>;

/** How the session got past the second factor; carried over when it becomes `FULL`. */
export interface LoginMark {
  loginMethod: LoginMethod;
  loginRecoveryBatchId: string | null;
}

/** A `FULL` session that has not expired: the condition of every change from the settings. */
export function openFull(idHash: string, now: Date = new Date()) {
  return and(eq(sessions.idHash, idHash), eq(sessions.stage, 'FULL'), gt(sessions.expiresAt, now));
}

/**
 * The unfinished session, only while it may still take a step: in `stage`, not expired and below
 * the limit of wrong codes. Every write of a step carries this condition, because the guard's
 * check of the session is older than the write.
 */
export function openStep(idHash: string, stage: UnfinishedStage, now: Date = new Date()) {
  return and(
    eq(sessions.idHash, idHash),
    eq(sessions.stage, stage),
    gt(sessions.expiresAt, now),
    lt(sessions.failedAttempts, CODE_SESSION_FAILURE_LIMIT),
  );
}

@Injectable()
export class SessionService {
  constructor(@Inject(DB) private readonly db: Database) {}

  /**
   * Creates a session in `stage` and returns the raw token for the cookie; only its hash is
   * stored. `FULL` lives 30 days (7 idle), any other stage 15 minutes.
   */
  async create(
    userId: string,
    meta: SessionMeta,
    stage: LoginStage,
    db: Db = this.db,
    mark?: LoginMark,
  ): Promise<IssuedSession> {
    const token = generateSessionToken();
    const now = new Date();
    const lifetime = stage === 'FULL' ? SESSION_ABSOLUTE_TIMEOUT_MS : UNFINISHED_SESSION_MS;
    const expiresAt = new Date(now.getTime() + lifetime);
    await db.insert(sessions).values({
      idHash: hashSessionToken(token),
      userId,
      userAgent: meta.userAgent?.slice(0, USER_AGENT_MAX) ?? null,
      ip: meta.ip ?? null,
      createdAt: now,
      lastUsedAt: now,
      expiresAt,
      stage,
      ...mark,
    });
    return { token, expiresAt };
  }

  /**
   * Resolves a token to its user and stage. Expired sessions (idle or absolute) are deleted
   * and treated as absent. Refreshes `last_used_at` at most once per minute.
   */
  async resolve(token: string, now: Date = new Date()): Promise<AuthContext | null> {
    const idHash = hashSessionToken(token);
    const [row] = await this.db
      .select({
        userId: users.id,
        email: users.email,
        isSuperAdmin: users.isSuperAdmin,
        lastUsedAt: sessions.lastUsedAt,
        expiresAt: sessions.expiresAt,
        stage: sessions.stage,
        loginMethod: sessions.loginMethod,
        loginRecoveryBatchId: sessions.loginRecoveryBatchId,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(eq(sessions.idHash, idHash))
      .limit(1);
    if (!row) return null;

    const idleDeadline = row.lastUsedAt.getTime() + SESSION_IDLE_TIMEOUT_MS;
    if (row.expiresAt.getTime() <= now.getTime() || idleDeadline <= now.getTime()) {
      await this.revoke(idHash);
      return null;
    }

    if (now.getTime() - row.lastUsedAt.getTime() >= SESSION_TOUCH_INTERVAL_MS) {
      await this.db
        .update(sessions)
        .set({ lastUsedAt: now })
        .where(and(eq(sessions.idHash, idHash), lt(sessions.lastUsedAt, now)));
    }

    return {
      userId: row.userId,
      email: row.email,
      isSuperAdmin: row.isSuperAdmin,
      stage: row.stage,
      sessionIdHash: idHash,
      loginMethod: row.loginMethod,
      loginRecoveryBatchId: row.loginRecoveryBatchId,
    };
  }

  /**
   * Finishes a login: deletes the unfinished session and creates a `FULL` one (new token) in the
   * caller's transaction. Returns null when the session may not take the step any more (finished,
   * revoked or expired in the meantime), so it can never be finished twice. The new session keeps
   * the login mark (how the second factor was passed). Set the cookie only after the commit.
   */
  async promote(
    tx: Db,
    idHash: string,
    userId: string,
    from: UnfinishedStage,
  ): Promise<IssuedSession | null> {
    const [old] = await tx
      .delete(sessions)
      .where(and(openStep(idHash, from), eq(sessions.userId, userId)))
      .returning({
        userAgent: sessions.userAgent,
        ip: sessions.ip,
        loginMethod: sessions.loginMethod,
        loginRecoveryBatchId: sessions.loginRecoveryBatchId,
      });
    if (!old) return null;
    const { userAgent, ip, ...mark } = old;
    return this.create(userId, { userAgent, ip }, 'FULL', tx, mark);
  }

  /**
   * Gives an open `FULL` session a new id (a password change in the settings): the same row keeps
   * its absolute expiry, login mark, browser and address, so the 30 days of the login are not
   * extended; the old id stops working at once. Idle time starts over, the count of wrong
   * re-checks too, and a draft of a new authenticator is dropped (it belonged to the old id).
   * Null when the session is gone. Set the cookie only after the commit.
   */
  async rotate(
    tx: Db,
    idHash: string,
    userId: string,
    now: Date = new Date(),
  ): Promise<IssuedSession | null> {
    const token = generateSessionToken();
    const [rotated] = await tx
      .update(sessions)
      .set({
        idHash: hashSessionToken(token),
        lastUsedAt: now,
        failedRechecks: 0,
        totpPendingSecretEnc: null,
        totpPendingStartedAt: null,
      })
      .where(and(openFull(idHash, now), eq(sessions.userId, userId)))
      .returning({ expiresAt: sessions.expiresAt });
    return rotated ? { token, expiresAt: rotated.expiresAt } : null;
  }

  /**
   * Sends an open `FULL` session back to `RECOVERY_CODES` (authenticator replaced, codes
   * re-issued): the panel stays closed until a new set is confirmed, which issues a new `FULL`
   * session. Lives 15 minutes from now, like any unfinished stage. The session is marked as a
   * return from the settings (no login is recorded when it finishes). False when it is gone.
   */
  async toRecoveryCodes(
    tx: Db,
    idHash: string,
    userId: string,
    mark?: LoginMark,
    now: Date = new Date(),
  ): Promise<boolean> {
    const moved = await tx
      .update(sessions)
      .set({
        stage: 'RECOVERY_CODES',
        expiresAt: new Date(now.getTime() + UNFINISHED_SESSION_MS),
        failedAttempts: 0,
        failedRechecks: 0,
        totpPendingSecretEnc: null,
        totpPendingStartedAt: null,
        issuedRecoveryBatchId: null,
        recoveryStepReentry: true,
        ...mark,
      })
      .where(and(openFull(idHash, now), eq(sessions.userId, userId)))
      .returning({ idHash: sessions.idHash });
    return moved.length === 1;
  }

  /** Deletes the user's unfinished sessions that already expired (their draft TOTP secrets too). */
  async deleteExpiredUnfinished(
    userId: string,
    db: Db = this.db,
    now: Date = new Date(),
  ): Promise<void> {
    await db
      .delete(sessions)
      .where(
        and(eq(sessions.userId, userId), ne(sessions.stage, 'FULL'), lte(sessions.expiresAt, now)),
      );
  }

  /**
   * Deletes up to `limit` sessions that expired (absolute or idle), so their IP, User-Agent and
   * draft TOTP secrets do not stay in the database. Rows locked by a running request are left
   * for the next batch.
   */
  async deleteExpiredBatch(limit: number, now: Date = new Date()): Promise<number> {
    const idleSince = new Date(now.getTime() - SESSION_IDLE_TIMEOUT_MS);
    return this.db.transaction(async (tx) => {
      const batch = await tx
        .select({ idHash: sessions.idHash })
        .from(sessions)
        .where(or(lte(sessions.expiresAt, now), lte(sessions.lastUsedAt, idleSince)))
        .limit(limit)
        .for('update', { skipLocked: true });
      if (batch.length === 0) return 0;
      await tx.delete(sessions).where(
        inArray(
          sessions.idHash,
          batch.map((s) => s.idHash),
        ),
      );
      return batch.length;
    });
  }

  /** Revokes the user's sessions that are in `stage`. Returns how many were deleted. */
  async revokeStage(tx: Db, userId: string, stage: UnfinishedStage): Promise<number> {
    const deleted = await tx
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), eq(sessions.stage, stage)))
      .returning({ idHash: sessions.idHash });
    return deleted.length;
  }

  /**
   * Revokes every session of the user except `keepIdHash` (spec §2.3: password change).
   * Returns how many were deleted.
   */
  async revokeOthers(tx: Db, userId: string, keepIdHash: string): Promise<number> {
    const deleted = await tx
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), ne(sessions.idHash, keepIdHash)))
      .returning({ idHash: sessions.idHash });
    return deleted.length;
  }

  /** Revokes every session of the user ("Log out everywhere"). Returns how many were deleted. */
  async revokeAll(tx: Db, userId: string): Promise<number> {
    const deleted = await tx
      .delete(sessions)
      .where(eq(sessions.userId, userId))
      .returning({ idHash: sessions.idHash });
    return deleted.length;
  }

  /** Revocation = delete the row (spec §2.3). Idempotent. */
  async revoke(idHash: string, db: Db = this.db): Promise<void> {
    await db.delete(sessions).where(eq(sessions.idHash, idHash));
  }

  /** Deletes the session of a cookie token; returns its user, or null if there was none. */
  async revokeToken(token: string, db: Db = this.db): Promise<string | null> {
    const [deleted] = await db
      .delete(sessions)
      .where(eq(sessions.idHash, hashSessionToken(token)))
      .returning({ userId: sessions.userId });
    return deleted?.userId ?? null;
  }
}
