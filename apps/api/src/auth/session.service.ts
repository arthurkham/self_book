import { Inject, Injectable } from '@nestjs/common';
import { and, eq, lt } from 'drizzle-orm';

import { DB, type Database } from '../db/db.module';
import { sessions, users } from '../db/schema';
import type { AuthContext } from './auth-context';
import { generateSessionToken, hashSessionToken } from './session-token';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Session lifetimes (spec §2.3). */
export const SESSION_IDLE_TIMEOUT_MS = 7 * DAY;
export const SESSION_ABSOLUTE_TIMEOUT_MS = 30 * DAY;
/** `last_used_at` is written at most this often, to keep reads cheap. */
export const SESSION_TOUCH_INTERVAL_MS = MINUTE;

const USER_AGENT_MAX = 512;

export interface IssuedSession {
  token: string;
  expiresAt: Date;
}

@Injectable()
export class SessionService {
  constructor(@Inject(DB) private readonly db: Database) {}

  /** Creates a session and returns the raw token for the cookie. The token itself is never stored. */
  async create(
    userId: string,
    meta: { userAgent?: string | undefined; ip?: string | undefined },
  ): Promise<IssuedSession> {
    const token = generateSessionToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_ABSOLUTE_TIMEOUT_MS);
    await this.db.insert(sessions).values({
      idHash: hashSessionToken(token),
      userId,
      userAgent: meta.userAgent?.slice(0, USER_AGENT_MAX) ?? null,
      ip: meta.ip ?? null,
      createdAt: now,
      lastUsedAt: now,
      expiresAt,
    });
    return { token, expiresAt };
  }

  /**
   * Resolves a token to its user. Expired sessions (idle or absolute) are deleted and
   * treated as absent. Refreshes `last_used_at` at most once per minute.
   */
  async resolve(token: string, now: Date = new Date()): Promise<AuthContext | null> {
    const idHash = hashSessionToken(token);
    const [row] = await this.db
      .select({
        userId: users.id,
        email: users.email,
        isSuperAdmin: users.isSuperAdmin,
        mustChangePassword: users.mustChangePassword,
        lastUsedAt: sessions.lastUsedAt,
        expiresAt: sessions.expiresAt,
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
      mustChangePassword: row.mustChangePassword,
      sessionIdHash: idHash,
    };
  }

  /** Revocation = delete the row (spec §2.3). Idempotent. */
  async revoke(idHash: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.idHash, idHash));
  }

  async revokeToken(token: string): Promise<void> {
    await this.revoke(hashSessionToken(token));
  }
}
