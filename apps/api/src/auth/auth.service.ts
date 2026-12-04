import { randomUUID } from 'node:crypto';

import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  LoginRequest,
  LoginStage,
  MeResponse,
  PasswordProblem,
  RecoveryCodesResponse,
  RecoveryCodesStatusResponse,
} from '@selfbook/contracts';
import { and, eq, isNull, lt, or, sql } from 'drizzle-orm';

import { AuditService } from '../audit/audit.service';
import type { RequestMeta } from '../common/request-meta';
import { validationException } from '../common/validation';
import { FieldEncryption, totpAad } from '../crypto/field-encryption';
import { DB, type Database } from '../db/db.module';
import { recoveryCodes, sessions, users } from '../db/schema';
import type { AuthContext } from './auth-context';
import {
  invalidCode,
  invalidCredentials,
  SessionClosedException,
  staleBatch,
  unauthenticated,
} from './auth-errors';
import { CLOCK, type Clock } from './clock';
import { normalizePassword, passwordProblem } from './password-policy';
import { PasswordService } from './password.service';
import {
  currentCodeSet,
  recoveryCodesDone,
  recoveryCodesLeft,
  renewalClock,
} from './recovery-code-sets';
import { generateRecoveryCodes, normalizeRecoveryCode } from './recovery-codes';
import {
  type Attempt,
  CODE_SESSION_FAILURE_LIMIT,
  SecondFactorLimits,
} from './second-factor-limits';
import { SecurityAlertsService } from './security-alerts.service';
import {
  type Db,
  type IssuedSession,
  type LoginMark,
  openFull,
  openStep,
  SessionService,
  type UnfinishedStage,
} from './session.service';
import { generateTotpSecret, matchTotpStep, totpUri } from './totp';
import { TotpLabels } from './totp-labels';
import { type Tx, type UserRow, withUserLock } from './user-lock';

export { SessionClosedException } from './auth-errors';

/** Result of a step: the stage the session is in now, and a new session when it became `FULL`. */
export interface StepResult {
  stage: LoginStage;
  /** Set when the login finished: the cookie must be replaced with this token. */
  session?: IssuedSession;
}

/** The second factor a wrong code was given for. */
type CodeFactor = 'TOTP' | 'RECOVERY_CODE';

/**
 * Login and its stages (spec §2.2–2.4, ADR-0004, ADR-0005): password, forced password change,
 * TOTP enrollment, recovery codes, and on every later login a TOTP code or a recovery code.
 *
 * Everything that issues or moves a session, or replaces what a login depends on, runs under a
 * lock of the user row (`withUserLock`) and checks the user and the session again inside it, so
 * parallel requests cannot skip or repeat a step, or act on a password or codes just replaced.
 * Slow work (Argon2) happens before the lock.
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(CLOCK) private readonly clock: Clock,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly encryption: FieldEncryption,
    private readonly limits: SecondFactorLimits,
    private readonly audit: AuditService,
    private readonly alerts: SecurityAlertsService,
    private readonly labels: TotpLabels,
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

    return withUserLock(this.db, user.id, async (tx, current) => {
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

  /**
   * `GET /me`: the stage; for a `FULL` session also the email, how it passed the second factor and
   * the recovery codes left.
   */
  async me(auth: AuthContext): Promise<MeResponse> {
    if (auth.stage !== 'FULL') return { stage: auth.stage };
    return {
      stage: 'FULL',
      email: auth.email,
      loginMethod: auth.loginMethod,
      recoveryCodesLeft: await recoveryCodesLeft(await this.user(auth.userId), this.db),
    };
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
    await withUserLock(this.db, auth.userId, async (tx) => {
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
    return withUserLock(this.db, user.id, async (tx, current) => {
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
    const stored = await withUserLock(this.db, auth.userId, async (tx) => {
      await tx
        .update(sessions)
        .set({ totpPendingSecretEnc: draft, totpPendingStartedAt: new Date() })
        .where(
          and(openStep(auth.sessionIdHash, 'TOTP_SETUP'), isNull(sessions.totpPendingSecretEnc)),
        );
      return this.pendingSecret(auth, tx);
    });
    const secret = this.encryption.decrypt(stored, aad);
    return { otpauthUri: totpUri(secret, await this.labels.issuer(), auth.email) };
  }

  /**
   * Stage `TOTP_SETUP`: a valid code activates the draft secret. The code also counts as the
   * second factor of this login, so its step is stored as used.
   */
  async confirmTotpSetup(auth: AuthContext, code: string, meta: RequestMeta): Promise<StepResult> {
    return this.limitedTotp(auth, meta, (now) => this.activateTotp(auth, code, now, meta));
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

    await withUserLock(this.db, auth.userId, async (tx) => {
      await this.move(tx, auth, 'TOTP_SETUP', {
        stage: 'RECOVERY_CODES',
        totpPendingSecretEnc: null,
        totpPendingStartedAt: null,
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
   * never confirmed or a new set is owed.
   */
  async verifyTotp(auth: AuthContext, code: string, meta: RequestMeta): Promise<StepResult> {
    return this.limitedTotp(auth, meta, (now) => this.acceptTotp(auth, code, now, meta));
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

    return withUserLock(this.db, user.id, async (tx, current): Promise<StepResult | null> => {
      // The authenticator was replaced since the read: the old secret proves nothing.
      if (current.totpSecretEnc !== user.totpSecretEnc) return null;
      if (!(await acceptTotpStep(tx, user.id, step))) return null; // a replay
      if (!(await recoveryCodesDone(current, tx))) {
        await this.move(tx, auth, 'TOTP_VERIFY', { stage: 'RECOVERY_CODES', failedAttempts: 0 });
        return { stage: 'RECOVERY_CODES' };
      }
      const session = await this.sessions.promote(tx, auth.sessionIdHash, user.id, 'TOTP_VERIFY');
      if (!session) throw unauthenticated();
      await this.recordLogin(tx, user.id, 'TOTP_VERIFY', 'PASSWORD_TOTP', meta);
      return { stage: 'FULL', session };
    });
  }

  /**
   * Stage `TOTP_VERIFY`: a recovery code instead of the TOTP code (ADR-0005). Consumes the code,
   * revokes the other sessions and alerts. Opens the panel, or `RECOVERY_CODES` while a set is
   * unconfirmed or a new one is owed. Input of the wrong shape is refused before any Argon2id work
   * and counts against the IP limit only.
   */
  async useRecoveryCode(auth: AuthContext, input: string, meta: RequestMeta): Promise<StepResult> {
    const code = normalizeRecoveryCode(input);
    const attempt = this.limits.recovery(
      meta.ip ?? 'unknown',
      auth.userId,
      this.clock.now(),
      code !== null,
    );
    if (!attempt || code === null) throw invalidCode();
    let result: StepResult | null;
    try {
      result = await this.acceptRecoveryCode(auth, code, meta);
    } catch (err) {
      attempt.right(); // not a wrong code: do not count it
      throw err;
    } finally {
      attempt.finish();
    }
    if (result) {
      attempt.right();
      return result;
    }
    return this.wrongCode(auth, meta, 'RECOVERY_CODE');
  }

  /** Null: no unused code of the current set matches (also one used by a parallel request). */
  private async acceptRecoveryCode(
    auth: AuthContext,
    code: string,
    meta: RequestMeta,
  ): Promise<StepResult | null> {
    const candidates = await this.db
      .select({ id: recoveryCodes.id, codeHash: recoveryCodes.codeHash })
      .from(recoveryCodes)
      .where(and(eq(recoveryCodes.userId, auth.userId), isNull(recoveryCodes.usedAt)));
    let matchId: string | null = null;
    for (const candidate of candidates) {
      if (await this.passwords.verify(candidate.codeHash, code)) {
        matchId = candidate.id;
        break;
      }
    }
    if (!matchId) return null;
    const codeId = matchId;

    return withUserLock(this.db, auth.userId, async (tx, current): Promise<StepResult | null> => {
      await this.requireOpenStep(tx, auth, 'TOTP_VERIFY');
      // Conditional: of two requests with the same code only one consumes it.
      const [used] = await tx
        .update(recoveryCodes)
        .set({ usedAt: sql`now()` })
        .where(and(eq(recoveryCodes.id, codeId), isNull(recoveryCodes.usedAt)))
        .returning({ batchId: recoveryCodes.batchId });
      if (!used) return null;

      const revokedSessions = await this.sessions.revokeOthers(tx, auth.userId, auth.sessionIdHash);
      const mark: LoginMark = { loginMethod: 'RECOVERY_CODE', loginRecoveryBatchId: used.batchId };
      let result: StepResult;
      if (await recoveryCodesDone(current, tx)) {
        await this.move(tx, auth, 'TOTP_VERIFY', mark);
        const session = await this.sessions.promote(
          tx,
          auth.sessionIdHash,
          auth.userId,
          'TOTP_VERIFY',
        );
        if (!session) throw unauthenticated();
        result = { stage: 'FULL', session };
      } else {
        await this.move(tx, auth, 'TOTP_VERIFY', {
          ...mark,
          stage: 'RECOVERY_CODES',
          failedAttempts: 0,
        });
        result = { stage: 'RECOVERY_CODES' };
      }

      const eventId = randomUUID();
      const alertQueued = await this.alerts.publish(tx, {
        eventId,
        kind: 'RECOVERY_CODE_LOGIN',
        userId: auth.userId,
        occurredAt: new Date().toISOString(),
      });
      await this.audit.record(tx, {
        id: eventId,
        type: 'auth.recovery_code.used',
        userId: auth.userId,
        meta,
        target: { type: 'recovery_code_batch', id: used.batchId },
        details: {
          nextStage: result.stage,
          codesLeft: (await currentCodeSet(tx, auth.userId))?.unused ?? 0,
          revokedSessions,
          alertQueued,
        },
      });
      if (result.stage === 'FULL') {
        await this.recordLogin(tx, auth.userId, 'TOTP_VERIFY', 'RECOVERY_CODE', meta);
      }
      return result;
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
    const salonName = await this.labels.issuer();
    await withUserLock(this.db, auth.userId, async (tx) => {
      await this.requireOpenStep(tx, auth, 'RECOVERY_CODES');
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, auth.userId));
      await tx.insert(recoveryCodes).values(
        hashes.map((codeHash) => ({
          userId: auth.userId,
          batchId,
          codeHash,
          // Same clock as the renewal mark (see renewalClock): taken under the user lock.
          createdAt: renewalClock(),
        })),
      );
      // The session now owns the set it is about to show: only it can confirm it as "just shown".
      await tx
        .update(sessions)
        .set({ issuedRecoveryBatchId: batchId })
        .where(openStep(auth.sessionIdHash, 'RECOVERY_CODES'));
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
   * Stage `RECOVERY_CODES`: the set this session may confirm without seeing its codes, and why a
   * new set is owed.
   */
  async recoveryCodesStatus(auth: AuthContext): Promise<RecoveryCodesStatusResponse> {
    return withUserLock(this.db, auth.userId, async (tx, user) => {
      const session = await this.requireOpenStep(tx, auth, 'RECOVERY_CODES');
      const set = await currentCodeSet(tx, auth.userId);
      const saved = set && savedSetConfirmable(session, set) ? set : null;
      return {
        savedSet: saved && { batchId: saved.batchId, codesLeft: saved.unused },
        renewal: user.recoveryCodesRenewalReason,
      };
    });
  }

  /**
   * Stage `RECOVERY_CODES`: confirms a set and finishes the step (ADR-0005). The set must be the
   * current one and, while a renewal is owed, newer than the renewal. Without `saved` it must be
   * the set this very session issued (stored on the session, checked under the lock); with
   * `saved`, the set the session was opened with, while it has an unused code. Other sessions of
   * the user that wait for this step are revoked: they could replace the set. A login is
   * recorded only when the step finishes one, not when a `FULL` session comes back from the
   * settings.
   */
  async confirmRecoveryCodes(
    auth: AuthContext,
    batchId: string,
    saved: boolean,
    meta: RequestMeta,
  ): Promise<StepResult> {
    return withUserLock(this.db, auth.userId, async (tx, user) => {
      const session = await this.requireOpenStep(tx, auth, 'RECOVERY_CODES');
      const set = await currentCodeSet(tx, auth.userId);
      if (!set || set.batchId !== batchId || !set.renews) throw staleBatch();
      if (saved ? !savedSetConfirmable(session, set) : session.issuedRecoveryBatchId !== batchId) {
        throw staleBatch();
      }

      const renewal = user.recoveryCodesRenewalReason;
      await tx
        .update(users)
        .set({
          recoveryCodesConfirmedBatchId: batchId,
          recoveryCodesRenewalRequiredAt: null,
          recoveryCodesRenewalReason: null,
          recoveryCodesWaivedAt: null,
        })
        .where(eq(users.id, auth.userId));
      const issued = await this.sessions.promote(
        tx,
        auth.sessionIdHash,
        auth.userId,
        'RECOVERY_CODES',
      );
      if (!issued) throw unauthenticated();
      const revokedSessions = await this.sessions.revokeStage(tx, auth.userId, 'RECOVERY_CODES');

      const eventId = randomUUID();
      // A new authenticator alerted at activation; a re-issue alerts once its set is confirmed.
      const alertQueued =
        renewal === 'REISSUE'
          ? await this.alerts.publish(tx, {
              eventId,
              kind: 'RECOVERY_CODES_REISSUED',
              userId: auth.userId,
              occurredAt: new Date().toISOString(),
            })
          : undefined;
      await this.audit.record(tx, {
        id: eventId,
        type: 'auth.recovery_codes.confirmed',
        userId: auth.userId,
        meta,
        target: { type: 'recovery_code_batch', id: batchId },
        details: {
          revokedSessions,
          saved,
          renewal,
          ...(alertQueued === undefined ? {} : { alertQueued }),
        },
      });
      if (!session.recoveryStepReentry) {
        await this.recordLogin(tx, auth.userId, 'RECOVERY_CODES', session.loginMethod, meta);
      }
      return { stage: 'FULL' as const, session: issued };
    });
  }

  /**
   * Runs a step that takes a TOTP code within the per-IP and per-account limits. `check` returns
   * null for a wrong code; the attempt stays counted against the account only then.
   */
  private async limitedTotp(
    auth: AuthContext,
    meta: RequestMeta,
    check: (now: number) => Promise<StepResult | null>,
  ): Promise<StepResult> {
    const now = this.clock.now();
    const attempt: Attempt = this.limits.totp(meta.ip ?? 'unknown', auth.userId, now);
    let result: StepResult | null;
    try {
      result = await check(now);
    } catch (err) {
      attempt.right();
      throw err;
    }
    if (result) {
      attempt.right();
      return result;
    }
    return this.wrongCode(auth, meta, 'TOTP');
  }

  /**
   * A wrong code (TOTP or recovery): counts against the session's limit; the 5th wrong code in a
   * session deletes it, in the same transaction as the count. Never logs the code.
   */
  private async wrongCode(
    auth: AuthContext,
    meta: RequestMeta,
    factor: CodeFactor,
  ): Promise<never> {
    this.logger.warn(`Wrong ${factor === 'TOTP' ? 'TOTP' : 'recovery'} code (stage ${auth.stage})`);
    const failures = await withUserLock(this.db, auth.userId, async (tx) => {
      const [row] = await tx
        .update(sessions)
        .set({ failedAttempts: sql`${sessions.failedAttempts} + 1` })
        .where(openStep(auth.sessionIdHash, auth.stage as UnfinishedStage))
        .returning({ failedAttempts: sessions.failedAttempts });
      if (!row) throw unauthenticated();
      await this.audit.record(tx, {
        type: factor === 'TOTP' ? 'auth.totp.rejected' : 'auth.recovery_code.rejected',
        userId: auth.userId,
        meta,
        details: { stage: auth.stage, failedAttempts: row.failedAttempts },
      });
      if (row.failedAttempts >= CODE_SESSION_FAILURE_LIMIT) {
        await this.closeLoginSession(tx, auth, meta);
      }
      return row.failedAttempts;
    });
    if (failures >= CODE_SESSION_FAILURE_LIMIT) throw new SessionClosedException();
    throw invalidCode();
  }

  /** Deletes an unfinished login after too many wrong codes and tells the account owner. */
  private async closeLoginSession(tx: Tx, auth: AuthContext, meta: RequestMeta): Promise<void> {
    await this.sessions.revoke(auth.sessionIdHash, tx);
    const eventId = randomUUID();
    // Every closed login queues an alert; how often one is emailed is decided at delivery.
    const alertQueued = await this.alerts.publish(tx, {
      eventId,
      kind: 'LOGIN_SESSION_CLOSED',
      userId: auth.userId,
      occurredAt: new Date().toISOString(),
    });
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
    loginMethod: LoginMark['loginMethod'],
    meta: RequestMeta,
  ): Promise<void> {
    await this.audit.record(tx, {
      type: 'auth.login.succeeded',
      userId,
      meta,
      details: { fromStage, loginMethod },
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

  /** Locks the session while it may take a step of `stage`; `401` otherwise. Returns its state. */
  private async requireOpenStep(
    tx: Tx,
    auth: AuthContext,
    stage: UnfinishedStage,
  ): Promise<OpenSession> {
    const [row] = await tx
      .select({
        loginMethod: sessions.loginMethod,
        loginRecoveryBatchId: sessions.loginRecoveryBatchId,
        issuedRecoveryBatchId: sessions.issuedRecoveryBatchId,
        recoveryStepReentry: sessions.recoveryStepReentry,
      })
      .from(sessions)
      .where(openStep(auth.sessionIdHash, stage))
      .for('update');
    if (!row) throw unauthenticated();
    return row;
  }

  /**
   * `401` unless the session is still there: the guard checked it before the lock, and a
   * parallel request may have revoked it since.
   */
  private async requireFullSession(tx: Tx, auth: AuthContext): Promise<void> {
    const rows = await tx
      .select({ idHash: sessions.idHash })
      .from(sessions)
      .where(openFull(auth.sessionIdHash))
      .for('update');
    if (rows.length !== 1) throw unauthenticated();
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

/** What a locked unfinished session says about how it got here and which set it was shown. */
type OpenSession = LoginMark & {
  issuedRecoveryBatchId: string | null;
  recoveryStepReentry: boolean;
};

/**
 * Stores `step` as the last accepted TOTP step unless it is not newer than the stored one
 * (a replay). False for a replay.
 */
export async function acceptTotpStep(tx: Db, userId: string, step: number): Promise<boolean> {
  const accepted = await tx
    .update(users)
    .set({ totpLastStep: step })
    .where(and(eq(users.id, userId), or(isNull(users.totpLastStep), lt(users.totpLastStep, step))))
    .returning({ id: users.id });
  return accepted.length === 1;
}

/**
 * A set may be confirmed without being shown only in a session opened with one of its codes,
 * while it has an unused code and can finish a renewal (ADR-0005).
 */
function savedSetConfirmable(
  session: LoginMark,
  set: { batchId: string; unused: number; renews: boolean },
): boolean {
  return (
    session.loginMethod === 'RECOVERY_CODE' &&
    session.loginRecoveryBatchId === set.batchId &&
    set.unused > 0 &&
    set.renews
  );
}

/** Stage of a new session after a valid password (spec §2.3). */
export function stageAtLogin(
  user: Pick<UserRow, 'mustChangePassword' | 'totpEnabledAt'>,
): LoginStage {
  if (user.mustChangePassword) return 'PASSWORD_CHANGE';
  if (!user.totpEnabledAt) return 'TOTP_SETUP';
  return 'TOTP_VERIFY';
}
