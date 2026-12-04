import { randomUUID } from 'node:crypto';

import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import {
  AuthErrorCode,
  type LoginRequest,
  type LoginStage,
  type PasswordProblem,
  type RecoveryCodesResponse,
} from '@selfbook/contracts';
import { and, count, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';

import { AuditService } from '../audit/audit.service';
import type { RequestMeta } from '../common/request-meta';
import { validationException } from '../common/validation';
import { FieldEncryption, totpAad } from '../crypto/field-encryption';
import { DB, type Database } from '../db/db.module';
import { recoveryCodes, sessions, users } from '../db/schema';
import { SalonSettingsService } from '../salon/salon-settings.service';
import type { AuthContext } from './auth-context';
import { CLOCK, type Clock } from './clock';
import { normalizePassword, passwordProblem } from './password-policy';
import { PasswordService } from './password.service';
import { generateRecoveryCodes } from './recovery-codes';
import { SecurityAlertsService } from './security-alerts.service';
import {
  type Db,
  type IssuedSession,
  openStep,
  SessionService,
  type UnfinishedStage,
} from './session.service';
import { generateTotpSecret, matchTotpStep, totpUri } from './totp';
import { TOTP_SESSION_FAILURE_LIMIT, TotpLimits } from './totp-limits';

/** A series of closed logins sends at most one alert email in this time (ADR-0005). */
export const LOGIN_CLOSED_ALERT_INTERVAL_MS = 15 * 60_000;

/** Result of a step: the stage the session is in now, and a new session when it became `FULL`. */
export interface StepResult {
  stage: LoginStage;
  /** Set when the login finished: the cookie must be replaced with this token. */
  session?: IssuedSession;
}

type UserRow = typeof users.$inferSelect;

const invalidCredentials = () =>
  new UnauthorizedException({
    code: AuthErrorCode.InvalidCredentials,
    message: 'Invalid email or password',
  });

const unauthenticated = () =>
  new UnauthorizedException({
    code: AuthErrorCode.Unauthenticated,
    message: 'Authentication required',
  });

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** The session was deleted after too many wrong codes: the controller clears the cookie. */
export class SessionClosedException extends UnauthorizedException {
  constructor() {
    super({ code: AuthErrorCode.Unauthenticated, message: 'Too many wrong codes, log in again' });
  }
}

/**
 * Login and its stages (spec §2.2–2.3, ADR-0004): password, forced password change, TOTP
 * enrollment, recovery codes, TOTP on every later login.
 *
 * Everything that issues or moves a session, or replaces what a login depends on, runs under a
 * lock of the user row (`withUserLock`) and checks the user and the session again inside it, so
 * parallel requests cannot skip or repeat a step, or act on a password or codes just replaced.
 * Slow work (Argon2) happens before the lock.
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly limits = new TotpLimits();

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly encryption: FieldEncryption,
    private readonly salon: SalonSettingsService,
    private readonly audit: AuditService,
    private readonly alerts: SecurityAlertsService,
  ) {}

  /**
   * Email + password. Unknown email and wrong password produce the same error and take the same
   * time (anti-enumeration). Creates a session (new token every time) in the stage the user
   * needs next.
   */
  async login(
    input: LoginRequest,
    meta: RequestMeta,
  ): Promise<StepResult & { session: IssuedSession }> {
    const [user] = await this.db.select().from(users).where(eq(users.email, input.email)).limit(1);
    const valid = user
      ? await this.passwords.verifyTyped(user.passwordHash, input.password)
      : await this.passwords.verifyAgainstDummy(input.password);
    if (!user || !valid) {
      await this.audit.recordAlone({
        type: 'auth.login.password_rejected',
        userId: user?.id ?? null,
        meta,
      });
      throw invalidCredentials();
    }

    return this.withUserLock(user.id, async (tx, current) => {
      // Changed while it was being verified: the old password gets no session.
      if (current.passwordHash !== user.passwordHash) throw invalidCredentials();
      await this.sessions.deleteExpiredUnfinished(user.id, tx);
      const stage = stageAtLogin(current);
      const session = await this.sessions.create(user.id, meta, stage, tx);
      await this.audit.record(tx, {
        type: 'auth.login.password_accepted',
        userId: user.id,
        meta,
        details: { stage },
      });
      return { stage, session };
    });
  }

  /** Deletes the session of a cookie token, if there is one (spec §2.3: revocation). */
  async logout(token: string, meta: RequestMeta): Promise<void> {
    await this.db.transaction(async (tx) => {
      const userId = await this.sessions.revokeToken(token, tx);
      if (!userId) return;
      await this.audit.record(tx, {
        type: 'auth.sessions.revoked',
        userId,
        meta,
        details: { reason: 'LOGOUT', revokedSessions: 1 },
      });
    });
  }

  /** "Log out everywhere": revokes every session of the account, the current one included. */
  async logoutEverywhere(auth: AuthContext, meta: RequestMeta): Promise<void> {
    await this.withUserLock(auth.userId, async (tx) => {
      await this.requireFullSession(tx, auth);
      const revokedSessions = await this.sessions.revokeAll(tx, auth.userId);
      await this.audit.record(tx, {
        type: 'auth.sessions.revoked',
        userId: auth.userId,
        meta,
        details: { reason: 'LOGOUT_ALL', revokedSessions },
      });
    });
  }

  /** Stage `PASSWORD_CHANGE`: sets the new password and revokes the user's other sessions. */
  async changePassword(
    auth: AuthContext,
    newPassword: string,
    meta: RequestMeta,
  ): Promise<StepResult> {
    const user = await this.user(auth.userId);
    const problem: PasswordProblem | null =
      passwordProblem(newPassword, user.email) ??
      ((await this.passwords.verifyTyped(user.passwordHash, newPassword))
        ? 'SAME_AS_CURRENT'
        : null);
    if (problem) throw validationException([{ message: problem, path: ['newPassword'] }]);

    const passwordHash = await this.passwords.hash(normalizePassword(newPassword));
    return this.withUserLock(user.id, async (tx, current) => {
      if (!current.mustChangePassword || current.passwordHash !== user.passwordHash) {
        throw unauthenticated();
      }
      const stage = current.totpEnabledAt ? 'TOTP_VERIFY' : 'TOTP_SETUP';
      await this.move(tx, auth, 'PASSWORD_CHANGE', { stage });
      await tx
        .update(users)
        .set({ passwordHash, mustChangePassword: false })
        .where(eq(users.id, user.id));
      const revokedSessions = await this.sessions.revokeOthers(tx, user.id, auth.sessionIdHash);
      await this.audit.record(tx, {
        type: 'auth.password.changed',
        userId: user.id,
        meta,
        details: { source: 'FIRST_LOGIN', revokedSessions },
      });
      return { stage };
    });
  }

  /**
   * Stage `TOTP_SETUP`: the draft secret of this session as an `otpauth://` URI. The first call
   * creates it; later calls (also parallel ones) return the same one.
   */
  async startTotpSetup(auth: AuthContext): Promise<{ otpauthUri: string }> {
    const aad = totpAad.pending(auth.userId);
    const draft = this.encryption.encrypt(generateTotpSecret(), aad);
    const stored = await this.withUserLock(auth.userId, async (tx) => {
      await tx
        .update(sessions)
        .set({ totpPendingSecretEnc: draft })
        .where(
          and(openStep(auth.sessionIdHash, 'TOTP_SETUP'), isNull(sessions.totpPendingSecretEnc)),
        );
      return this.pendingSecret(auth, tx);
    });
    const secret = this.encryption.decrypt(stored, aad);
    return { otpauthUri: totpUri(secret, await this.salonName(), auth.email) };
  }

  /**
   * Stage `TOTP_SETUP`: a valid code activates the draft secret. The code also counts as the
   * second factor of this login, so its step is stored as used.
   */
  async confirmTotpSetup(auth: AuthContext, code: string, meta: RequestMeta): Promise<StepResult> {
    return this.limited(auth, meta, (now) => this.activateTotp(auth, code, now, meta));
  }

  /** Null: a wrong code. */
  private async activateTotp(
    auth: AuthContext,
    code: string,
    now: number,
    meta: RequestMeta,
  ): Promise<StepResult | null> {
    const secret = this.encryption.decrypt(
      await this.pendingSecret(auth),
      totpAad.pending(auth.userId),
    );
    const step = matchTotpStep(secret, code, now);
    if (step === null) return null;

    await this.withUserLock(auth.userId, async (tx) => {
      await this.move(tx, auth, 'TOTP_SETUP', {
        stage: 'RECOVERY_CODES',
        totpPendingSecretEnc: null,
        failedAttempts: 0,
      });
      const activated = await tx
        .update(users)
        .set({
          totpSecretEnc: this.encryption.encrypt(secret, totpAad.active(auth.userId)),
          totpEnabledAt: new Date(now),
          totpLastStep: step,
        })
        .where(and(eq(users.id, auth.userId), isNull(users.totpEnabledAt)))
        .returning({ id: users.id });
      if (activated.length !== 1) throw unauthenticated();
      await this.audit.record(tx, { type: 'auth.totp.enabled', userId: auth.userId, meta });
    });
    return { stage: 'RECOVERY_CODES' };
  }

  /**
   * Stage `TOTP_VERIFY`: the code of the active secret. A step at or before the last accepted one
   * is a replay. Finishes the login, or moves on to `RECOVERY_CODES` if the current set was
   * never confirmed.
   */
  async verifyTotp(auth: AuthContext, code: string, meta: RequestMeta): Promise<StepResult> {
    return this.limited(auth, meta, (now) => this.acceptTotp(auth, code, now, meta));
  }

  /** Null: a wrong code or a replayed one. */
  private async acceptTotp(
    auth: AuthContext,
    code: string,
    now: number,
    meta: RequestMeta,
  ): Promise<StepResult | null> {
    const user = await this.user(auth.userId);
    if (!user.totpSecretEnc) throw unauthenticated();
    const secret = this.encryption.decrypt(user.totpSecretEnc, totpAad.active(user.id));
    const step = matchTotpStep(secret, code, now);
    if (step === null) return null;

    return this.withUserLock(user.id, async (tx, current): Promise<StepResult | null> => {
      const accepted = await tx
        .update(users)
        .set({ totpLastStep: step })
        .where(
          and(eq(users.id, user.id), or(isNull(users.totpLastStep), lt(users.totpLastStep, step))),
        )
        .returning({ id: users.id });
      if (accepted.length !== 1) return null; // a replay
      if (!(await this.recoveryCodesDone(current, tx))) {
        await this.move(tx, auth, 'TOTP_VERIFY', { stage: 'RECOVERY_CODES', failedAttempts: 0 });
        return { stage: 'RECOVERY_CODES' };
      }
      const session = await this.sessions.promote(tx, auth.sessionIdHash, user.id, 'TOTP_VERIFY');
      if (!session) throw unauthenticated();
      await this.recordLogin(tx, user.id, 'TOTP_VERIFY', meta);
      return { stage: 'FULL', session };
    });
  }

  /**
   * Stage `RECOVERY_CODES`: a new set of 8 codes, replacing any previous set of the user. Shown
   * once; only Argon2id hashes are stored.
   */
  async issueRecoveryCodes(auth: AuthContext, meta: RequestMeta): Promise<RecoveryCodesResponse> {
    const codes = generateRecoveryCodes();
    const hashes = await Promise.all(codes.map((c) => this.passwords.hash(c.replace('-', ''))));
    const batchId = randomUUID();
    const salonName = await this.salonName();
    await this.withUserLock(auth.userId, async (tx) => {
      await this.requireOpenStep(tx, auth, 'RECOVERY_CODES');
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, auth.userId));
      await tx
        .insert(recoveryCodes)
        .values(hashes.map((codeHash) => ({ userId: auth.userId, batchId, codeHash })));
      await this.audit.record(tx, {
        type: 'auth.recovery_codes.issued',
        userId: auth.userId,
        meta,
        target: { type: 'recovery_code_batch', id: batchId },
      });
    });
    return { batchId, codes, salonName, email: auth.email };
  }

  /**
   * Stage `RECOVERY_CODES`: confirms the set that is current now and finishes the login. Other
   * sessions of the user that wait for this step are revoked: they could replace the set.
   */
  async confirmRecoveryCodes(
    auth: AuthContext,
    batchId: string,
    meta: RequestMeta,
  ): Promise<StepResult> {
    return this.withUserLock(auth.userId, async (tx) => {
      await this.requireOpenStep(tx, auth, 'RECOVERY_CODES');
      const [{ n } = { n: 0 }] = await tx
        .select({ n: count() })
        .from(recoveryCodes)
        .where(and(eq(recoveryCodes.userId, auth.userId), eq(recoveryCodes.batchId, batchId)));
      if (n === 0) {
        throw new ConflictException({
          code: AuthErrorCode.StaleBatch,
          message: 'These recovery codes were replaced by a newer set',
        });
      }
      await tx
        .update(users)
        .set({ recoveryCodesConfirmedBatchId: batchId })
        .where(eq(users.id, auth.userId));
      const session = await this.sessions.promote(
        tx,
        auth.sessionIdHash,
        auth.userId,
        'RECOVERY_CODES',
      );
      if (!session) throw unauthenticated();
      await this.sessions.revokeStage(tx, auth.userId, 'RECOVERY_CODES');
      await this.audit.record(tx, {
        type: 'auth.recovery_codes.confirmed',
        userId: auth.userId,
        meta,
        target: { type: 'recovery_code_batch', id: batchId },
      });
      await this.recordLogin(tx, auth.userId, 'RECOVERY_CODES', meta);
      return { stage: 'FULL' as const, session };
    });
  }

  /**
   * Runs a step that takes a TOTP code within the per-IP and per-user limits. `check` returns null
   * for a wrong code; the attempt stays counted against the user only then.
   */
  private async limited(
    auth: AuthContext,
    meta: RequestMeta,
    check: (now: number) => Promise<StepResult | null>,
  ): Promise<StepResult> {
    const now = this.clock.now();
    const giveBack = this.limits.attempt(meta.ip ?? 'unknown', auth.userId, now);
    let wrong = false;
    try {
      const result = await check(now);
      if (result) return result;
      wrong = true;
    } finally {
      if (!wrong) giveBack();
    }
    return this.wrongCode(auth, meta);
  }

  /**
   * A wrong code: counts against the session's limit; the 5th wrong code in a
   * session deletes it, in the same transaction as the count. Never logs the code.
   */
  private async wrongCode(auth: AuthContext, meta: RequestMeta): Promise<never> {
    this.logger.warn(`Wrong TOTP code (stage ${auth.stage})`);
    const failures = await this.withUserLock(auth.userId, async (tx) => {
      const [row] = await tx
        .update(sessions)
        .set({ failedAttempts: sql`${sessions.failedAttempts} + 1` })
        .where(openStep(auth.sessionIdHash, auth.stage as UnfinishedStage))
        .returning({ failedAttempts: sessions.failedAttempts });
      if (!row) throw unauthenticated();
      await this.audit.record(tx, {
        type: 'auth.totp.rejected',
        userId: auth.userId,
        meta,
        details: { stage: auth.stage, failedAttempts: row.failedAttempts },
      });
      if (row.failedAttempts >= TOTP_SESSION_FAILURE_LIMIT) {
        await this.closeLoginSession(tx, auth, meta);
      }
      return row.failedAttempts;
    });
    if (failures >= TOTP_SESSION_FAILURE_LIMIT) throw new SessionClosedException();
    throw new UnauthorizedException({ code: AuthErrorCode.InvalidCode, message: 'Wrong code' });
  }

  /** Deletes an unfinished login after too many wrong codes and tells the account owner. */
  private async closeLoginSession(tx: Tx, auth: AuthContext, meta: RequestMeta): Promise<void> {
    await this.sessions.revoke(auth.sessionIdHash, tx);
    const eventId = randomUUID();
    const alreadyAlerted = await this.audit.loginClosedAlertQueued(
      tx,
      auth.userId,
      LOGIN_CLOSED_ALERT_INTERVAL_MS,
    );
    const alertQueued =
      !alreadyAlerted &&
      (await this.alerts.publish(tx, {
        eventId,
        kind: 'LOGIN_SESSION_CLOSED',
        userId: auth.userId,
        occurredAt: new Date().toISOString(),
      }));
    await this.audit.record(tx, {
      id: eventId,
      type: 'auth.login_session.closed',
      userId: auth.userId,
      meta,
      details: { reason: 'WRONG_CODES', alertQueued },
    });
  }

  private async recordLogin(
    tx: Tx,
    userId: string,
    fromStage: LoginStage,
    meta: RequestMeta,
  ): Promise<void> {
    await this.audit.record(tx, {
      type: 'auth.login.succeeded',
      userId,
      meta,
      details: { fromStage },
    });
  }

  /**
   * Runs `step` in a transaction that holds a lock of the user row; `user` is read under the lock.
   * Take this lock first: one order of locks, no deadlocks.
   */
  private withUserLock<T>(userId: string, step: (tx: Tx, user: UserRow) => Promise<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('no key update');
      if (!user) throw unauthenticated();
      return step(tx, user);
    });
  }

  /** Writes a step to the session; `401` when it may not take that step any more. */
  private async move(
    tx: Tx,
    auth: AuthContext,
    from: UnfinishedStage,
    changes: Partial<typeof sessions.$inferInsert>,
  ): Promise<void> {
    const moved = await tx
      .update(sessions)
      .set(changes)
      .where(openStep(auth.sessionIdHash, from))
      .returning({ idHash: sessions.idHash });
    if (moved.length !== 1) throw unauthenticated();
  }

  private async requireOpenStep(tx: Tx, auth: AuthContext, stage: UnfinishedStage): Promise<void> {
    const rows = await tx
      .select({ idHash: sessions.idHash })
      .from(sessions)
      .where(openStep(auth.sessionIdHash, stage))
      .for('update');
    if (rows.length !== 1) throw unauthenticated();
  }

  /**
   * `401` unless the session is still there: the guard checked it before the lock, and a
   * parallel request may have revoked it since.
   */
  private async requireFullSession(tx: Tx, auth: AuthContext): Promise<void> {
    const rows = await tx
      .select({ idHash: sessions.idHash })
      .from(sessions)
      .where(
        and(
          eq(sessions.idHash, auth.sessionIdHash),
          eq(sessions.stage, 'FULL'),
          gt(sessions.expiresAt, new Date()),
        ),
      )
      .for('update');
    if (rows.length !== 1) throw unauthenticated();
  }

  /** Recovery codes are done when waived (pre-configured admin) or the current set is confirmed. */
  private async recoveryCodesDone(user: UserRow, db: Db): Promise<boolean> {
    if (user.recoveryCodesWaivedAt) return true;
    if (!user.recoveryCodesConfirmedBatchId) return false;
    const [{ n } = { n: 0 }] = await db
      .select({ n: count() })
      .from(recoveryCodes)
      .where(
        and(
          eq(recoveryCodes.userId, user.id),
          eq(recoveryCodes.batchId, user.recoveryCodesConfirmedBatchId),
        ),
      );
    return n > 0;
  }

  /** The label of this installation in an authenticator and in the recovery codes file. */
  private async salonName(): Promise<string> {
    return (await this.salon.get()).name.trim() || 'selfbook';
  }

  private async pendingSecret(auth: AuthContext, db: Db = this.db): Promise<string> {
    const [row] = await db
      .select({ secret: sessions.totpPendingSecretEnc })
      .from(sessions)
      .where(openStep(auth.sessionIdHash, 'TOTP_SETUP'))
      .limit(1);
    if (!row?.secret) throw unauthenticated();
    return row.secret;
  }

  private async user(id: string): Promise<UserRow> {
    const [user] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!user) throw unauthenticated();
    return user;
  }
}

/** Stage of a new session after a valid password (spec §2.3). */
export function stageAtLogin(
  user: Pick<UserRow, 'mustChangePassword' | 'totpEnabledAt'>,
): LoginStage {
  if (user.mustChangePassword) return 'PASSWORD_CHANGE';
  if (!user.totpEnabledAt) return 'TOTP_SETUP';
  return 'TOTP_VERIFY';
}
