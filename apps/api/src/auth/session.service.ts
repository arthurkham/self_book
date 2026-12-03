import { Inject, Injectable } from '@nestjs/common';
import type { LoginStage } from '@selfbook/contracts';
import { and, eq, lt, lte, ne } from 'drizzle-orm';

import { DB, type Database } from '../db/db.module';
import { sessions, users } from '../db/schema';
import type { AuthContext } from './auth-context';
import { generateSessionToken, hashSessionToken } from './session-token';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Session lifetimes (spec §2.3). */
export const SESSION_IDLE_TIMEOUT_MS = 7 * DAY;
export const SESSION_ABSOLUTE_TIMEOUT_MS = 30 * DAY;
/** A session that is not `FULL` lives this long after the password check (ADR-0004). */
export const UNFINISHED_SESSION_MS = 15 * MINUTE;
/** `last_used_at` is written at most this often, to keep reads cheap. */
export const SESSION_TOUCH_INTERVAL_MS = MINUTE;

const USER_AGENT_MAX = 512;

export interface IssuedSession {
  token: string;
  expiresAt: Date;
}

export interface SessionMeta {
  userAgent?: string | null | undefined;
  ip?: string | null | undefined;
}

/** A database handle or an open transaction. */
type Db = Pick<Database, 'insert' | 'delete' | 'update' | 'select'>;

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
    };
  }

  /**
   * Finishes a login: deletes the unfinished session and creates a `FULL` one (new token) in the
   * caller's transaction. Returns null when the unfinished session is gone (finished or revoked
   * in parallel), so it can never be finished twice. Set the cookie only after the commit.
   */
  async promote(tx: Db, idHash: string, userId: string): Promise<IssuedSession | null> {
    const [old] = await tx
      .delete(sessions)
      .where(
        and(eq(sessions.idHash, idHash), eq(sessions.userId, userId), ne(sessions.stage, 'FULL')),
      )
      .returning({ userAgent: sessions.userAgent, ip: sessions.ip });
    if (!old) return null;
    return this.create(userId, { userAgent: old.userAgent, ip: old.ip }, 'FULL', tx);
  }

  /** Deletes the user's unfinished sessions that already expired (their draft TOTP secrets too). */
  async deleteExpiredUnfinished(userId: string, now: Date = new Date()): Promise<void> {
    await this.db
      .delete(sessions)
      .where(
        and(eq(sessions.userId, userId), ne(sessions.stage, 'FULL'), lte(sessions.expiresAt, now)),
      );
  }

  /** Revokes every session of the user except `keepIdHash` (spec §2.3: password change). */
  async revokeOthers(tx: Db, userId: string, keepIdHash: string): Promise<void> {
    await tx
      .delete(sessions)
      .where(and(eq(sessions.userId, userId), ne(sessions.idHash, keepIdHash)));
  }

  /** Revocation = delete the row (spec §2.3). Idempotent. */
  async revoke(idHash: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.idHash, idHash));
  }

  async revokeToken(token: string): Promise<void> {
    await this.revoke(hashSessionToken(token));
  }
}
