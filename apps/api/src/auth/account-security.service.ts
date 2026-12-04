import { randomUUID } from 'node:crypto';

import { Inject, Injectable, Logger } from '@nestjs/common';
import { RecheckError, type TotpSetupStartResponse } from '@selfbook/contracts';
import { and, eq, sql } from 'drizzle-orm';

import { AuditService } from '../audit/audit.service';
import type { RecheckAction } from '../audit/audit-events';
import type { RequestMeta } from '../common/request-meta';
import { validationException } from '../common/validation';
import { FieldEncryption, totpAad } from '../crypto/field-encryption';
import { DB, type Database } from '../db/db.module';
import { recoveryCodes, sessions, users } from '../db/schema';
import type { AuthContext } from './auth-context';
import { draftExpired, SessionClosedException, unauthenticated } from './auth-errors';
import { acceptTotpStep, type StepResult } from './auth.service';
import { renewalClock } from './recovery-code-sets';
import { CLOCK, type Clock } from './clock';
import { normalizePassword, passwordProblem } from './password-policy';
import { PasswordService } from './password.service';
import { RECHECK_SESSION_FAILURE_LIMIT, SecondFactorLimits } from './second-factor-limits';
import { SecurityAlertsService } from './security-alerts.service';
import {
  type IssuedSession,
  openFull,
  SessionService,
  UNFINISHED_SESSION_MS,
} from './session.service';
import { generateTotpSecret, matchTotpStep, totpUri } from './totp';
import { hashSessionToken } from './session-token';
import { TotpLabels } from './totp-labels';
import { type Tx, type UserRow, withUserLock } from './user-lock';

/** A draft of a new authenticator lives this long after its checks passed (ADR-0005). */
export const TOTP_REPLACEMENT_DRAFT_MS = UNFINISHED_SESSION_MS;

/** What an action in an open session checks again. */
interface Factors {
  currentPassword?: string;
  /** A code of the current authenticator. */
  code?: string;
}

type Wrong = 'PASSWORD' | 'TOTP';

/**
 * Settings › Security actions (spec §2.3–2.4, ADR-0005): changing the password, replacing the
 * authenticator and re-issuing recovery codes. Each re-checks the factors it needs within the
 * in-memory limits; wrong re-checks in a row close the session. Replacing the authenticator and
 * re-issuing end at the `RECOVERY_CODES` step of the login wizard, which issues a new `FULL`
 * session; a password change gives the session a new id in place.
 */
@Injectable()
export class AccountSecurityService {
  private readonly logger = new Logger(AccountSecurityService.name);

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
   * Changes the password (spec §2.3, ADR-0005). In R1 the only factor re-checked is the current
   * password (a TOTP code is left for R2). Order: the limits (`429`), the current password
   * (a wrong one is counted on the session), then the rules for the new password (a refused rule
   * is not a wrong re-check). Argon2id runs before the user lock. In one transaction under the
   * lock: the user and the session are checked again, the hash is replaced, the session gets a new
   * id (it keeps the absolute expiry of its login), every other session is revoked, the event is
   * audited and the alert queued. Set the cookie only after the commit.
   */
  async changePassword(
    auth: AuthContext,
    input: { currentPassword: string; newPassword: string },
    meta: RequestMeta,
  ): Promise<StepResult & { session: IssuedSession }> {
    const user = await this.recheck(auth, meta, 'PASSWORD_CHANGE', {
      currentPassword: input.currentPassword,
    });
    const problem =
      passwordProblem(input.newPassword, user.email) ??
      ((await this.passwords.verifyTyped(user.passwordHash, input.newPassword))
        ? ('SAME_AS_CURRENT' as const)
        : null);
    if (problem) throw validationException([{ message: problem, path: ['newPassword'] }]);

    const passwordHash = await this.passwords.hash(normalizePassword(input.newPassword));
    return withUserLock(this.db, auth.userId, async (tx, current) => {
      // Changed while it was being checked: what was checked proves nothing any more.
      if (current.passwordHash !== user.passwordHash) throw unauthenticated();
      const session = await this.sessions.rotate(tx, auth.sessionIdHash, auth.userId);
      if (!session) throw unauthenticated();
      await tx.update(users).set({ passwordHash }).where(eq(users.id, auth.userId));
      const revokedSessions = await this.sessions.revokeOthers(
        tx,
        auth.userId,
        hashSessionToken(session.token),
      );

      const eventId = randomUUID();
      const alertQueued = await this.alerts.publish(tx, {
        eventId,
        kind: 'PASSWORD_CHANGED',
        userId: auth.userId,
        occurredAt: new Date().toISOString(),
      });
      await this.audit.record(tx, {
        id: eventId,
        type: 'auth.password.changed',
        userId: auth.userId,
        meta,
        details: { source: 'SETTINGS', revokedSessions, alertQueued },
      });
      return { stage: 'FULL' as const, session };
    });
  }

  /**
   * Starts replacing the authenticator: the current password, plus a code of the current
   * authenticator unless the session was opened with a recovery code (the server reads that from
   * the session). Stores a new draft secret on the session, valid 15 minutes; the old
   * authenticator keeps working until the draft is confirmed.
   */
  async startReplacement(
    auth: AuthContext,
    factors: Factors,
    meta: RequestMeta,
  ): Promise<TotpSetupStartResponse> {
    const needsCode = auth.loginMethod !== 'RECOVERY_CODE';
    if (needsCode && factors.code === undefined) {
      throw validationException([{ message: RecheckError.CodeRequired, path: ['code'] }]);
    }
    await this.recheck(
      auth,
      meta,
      'TOTP_REPLACE_START',
      needsCode ? factors : { currentPassword: factors.currentPassword },
    );

    const secret = generateTotpSecret();
    const draft = this.encryption.encrypt(secret, totpAad.pending(auth.userId));
    await withUserLock(this.db, auth.userId, async (tx) => {
      const started = await tx
        .update(sessions)
        .set({ totpPendingSecretEnc: draft, totpPendingStartedAt: sql`now()` })
        .where(openFull(auth.sessionIdHash))
        .returning({ idHash: sessions.idHash });
      if (started.length !== 1) throw unauthenticated();
      await this.audit.record(tx, {
        type: 'auth.totp.replacement_started',
        userId: auth.userId,
        meta,
      });
    });
    return { otpauthUri: totpUri(secret, await this.labels.issuer(), auth.email) };
  }

  /**
   * The first code of the new authenticator. Activates it, voids the old secret and the recovery
   * codes, revokes the other sessions and sends the session to `RECOVERY_CODES`, in one
   * transaction; audited and alerted. From now on the session counts as a TOTP login.
   */
  async finishReplacement(auth: AuthContext, code: string, meta: RequestMeta): Promise<StepResult> {
    const now = this.clock.now();
    const attempt = this.limits.recheck(meta.ip ?? 'unknown', auth.userId, now, {
      password: false,
      code: true,
    }).code!;
    let draft: string;
    try {
      draft = await this.replacementDraft(auth);
    } catch (err) {
      attempt.right();
      throw err;
    }
    const secret = this.encryption.decrypt(draft, totpAad.pending(auth.userId));
    const step = matchTotpStep(secret, code, now);
    if (step === null) return this.wrongRecheck(auth, meta, 'TOTP_REPLACE', ['TOTP']);
    attempt.right();

    return withUserLock(this.db, auth.userId, async (tx) => {
      // The age is read here, with the locks held: the check before the transaction may be
      // minutes older when this request waited for the user lock.
      const [session] = await tx
        .select({ draft: sessions.totpPendingSecretEnc, fresh: draftIsFresh() })
        .from(sessions)
        .where(openFull(auth.sessionIdHash))
        .for('update');
      if (!session) throw unauthenticated();
      // Replaced by a newer start in the meantime: that draft is the one to confirm.
      if (session.draft !== draft || !session.fresh) throw draftExpired();

      await tx
        .update(users)
        .set({
          totpSecretEnc: this.encryption.encrypt(secret, totpAad.active(auth.userId)),
          totpEnabledAt: new Date(now),
          totpLastStep: step,
          recoveryCodesConfirmedBatchId: null,
          recoveryCodesRenewalRequiredAt: renewalClock(),
          recoveryCodesRenewalReason: 'NEW_AUTHENTICATOR',
        })
        .where(eq(users.id, auth.userId));
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, auth.userId));
      const revokedSessions = await this.sessions.revokeOthers(tx, auth.userId, auth.sessionIdHash);
      const moved = await this.sessions.toRecoveryCodes(tx, auth.sessionIdHash, auth.userId, {
        loginMethod: 'PASSWORD_TOTP',
        loginRecoveryBatchId: null,
      });
      if (!moved) throw unauthenticated();

      const eventId = randomUUID();
      const alertQueued = await this.alerts.publish(tx, {
        eventId,
        kind: 'AUTHENTICATOR_REPLACED',
        userId: auth.userId,
        occurredAt: new Date().toISOString(),
      });
      await this.audit.record(tx, {
        id: eventId,
        type: 'auth.totp.replaced',
        userId: auth.userId,
        meta,
        details: { revokedSessions, alertQueued },
      });
      return { stage: 'RECOVERY_CODES' as const };
    });
  }

  /**
   * Re-issuing recovery codes: a code of the current authenticator, then the session waits at
   * `RECOVERY_CODES` and a new set is owed until one created after this moment is confirmed.
   * Other sessions stay.
   */
  async startReissue(auth: AuthContext, code: string, meta: RequestMeta): Promise<StepResult> {
    await this.recheck(auth, meta, 'RECOVERY_CODES_REISSUE', { code });
    return withUserLock(this.db, auth.userId, async (tx) => {
      await tx
        .update(users)
        .set({
          recoveryCodesRenewalRequiredAt: renewalClock(),
          recoveryCodesRenewalReason: 'REISSUE',
        })
        .where(eq(users.id, auth.userId));
      if (!(await this.sessions.toRecoveryCodes(tx, auth.sessionIdHash, auth.userId))) {
        throw unauthenticated();
      }
      await this.audit.record(tx, {
        type: 'auth.recovery_codes.reissue_started',
        userId: auth.userId,
        meta,
      });
      return { stage: 'RECOVERY_CODES' as const };
    });
  }

  /**
   * Checks the factors of an action. Limits come first (`429` without checking anything); all
   * factors are checked, and a TOTP step is consumed only when every factor was right. Then the
   * session's count of wrong re-checks starts over. Otherwise one wrong re-check is counted.
   * Returns the user as it was read for the check (its password hash is what was proven).
   */
  private async recheck(
    auth: AuthContext,
    meta: RequestMeta,
    action: RecheckAction,
    factors: Factors,
  ): Promise<UserRow> {
    const now = this.clock.now();
    const attempts = this.limits.recheck(meta.ip ?? 'unknown', auth.userId, now, {
      password: factors.currentPassword !== undefined,
      code: factors.code !== undefined,
    });
    const [user] = await this.db.select().from(users).where(eq(users.id, auth.userId)).limit(1);
    if (!user) {
      attempts.password?.right();
      attempts.code?.right();
      throw unauthenticated();
    }

    const wrong: Wrong[] = [];
    if (factors.currentPassword !== undefined) {
      if (await this.passwords.verifyTyped(user.passwordHash, factors.currentPassword)) {
        attempts.password!.right();
      } else wrong.push('PASSWORD');
    }
    let step: number | null = null;
    if (factors.code !== undefined) {
      step = user.totpSecretEnc
        ? matchTotpStep(
            this.encryption.decrypt(user.totpSecretEnc, totpAad.active(user.id)),
            factors.code,
            now,
          )
        : null;
      if (step === null) wrong.push('TOTP');
    }

    const passed = await withUserLock(this.db, auth.userId, async (tx, current) => {
      await this.requireFullSession(tx, auth);
      if (
        current.passwordHash !== user.passwordHash ||
        current.totpSecretEnc !== user.totpSecretEnc
      ) {
        // Changed while it was being checked: what was checked proves nothing any more.
        throw unauthenticated();
      }
      if (step !== null && wrong.length === 0 && !(await acceptTotpStep(tx, user.id, step))) {
        wrong.push('TOTP'); // a replay
      }
      if (wrong.length > 0) return false;
      await tx
        .update(sessions)
        .set({ failedRechecks: 0 })
        .where(eq(sessions.idHash, auth.sessionIdHash));
      return true;
    }).catch((err: unknown) => {
      attempts.code?.right();
      throw err;
    });
    if (passed) {
      attempts.code?.right();
      return user;
    }
    if (!wrong.includes('TOTP')) attempts.code?.right();
    return this.wrongRecheck(auth, meta, action, wrong);
  }

  /**
   * A wrong re-check: counted on the session; the 5th in a row deletes it (audited, no email).
   * Answers which field was wrong, or `401` when the session is gone.
   */
  private async wrongRecheck(
    auth: AuthContext,
    meta: RequestMeta,
    action: RecheckAction,
    wrong: Wrong[],
  ): Promise<never> {
    this.logger.warn(`Wrong re-check (${action}: ${wrong.join(', ')})`);
    const failures = await withUserLock(this.db, auth.userId, async (tx) => {
      const [row] = await tx
        .update(sessions)
        .set({ failedRechecks: sql`${sessions.failedRechecks} + 1` })
        .where(and(openFull(auth.sessionIdHash), eq(sessions.userId, auth.userId)))
        .returning({ failedRechecks: sessions.failedRechecks });
      if (!row) throw unauthenticated();
      await this.audit.record(tx, {
        type: 'auth.recheck.rejected',
        userId: auth.userId,
        meta,
        details: { action, wrong, failedRechecks: row.failedRechecks },
      });
      if (row.failedRechecks >= RECHECK_SESSION_FAILURE_LIMIT) {
        await this.sessions.revoke(auth.sessionIdHash, tx);
        await this.audit.record(tx, {
          type: 'auth.sessions.revoked',
          userId: auth.userId,
          meta,
          details: { reason: 'WRONG_RECHECKS', revokedSessions: 1 },
        });
      }
      return row.failedRechecks;
    });
    if (failures >= RECHECK_SESSION_FAILURE_LIMIT) throw new SessionClosedException();
    throw validationException(
      wrong.map((factor) =>
        factor === 'PASSWORD'
          ? { message: RecheckError.WrongPassword, path: ['currentPassword'] }
          : { message: RecheckError.WrongCode, path: ['code'] },
      ),
    );
  }

  /** The session's draft of a new authenticator; `409 DRAFT_EXPIRED` when none or too old. */
  private async replacementDraft(auth: AuthContext): Promise<string> {
    const [row] = await this.db
      .select({
        draft: sessions.totpPendingSecretEnc,
        fresh: draftIsFresh(),
      })
      .from(sessions)
      .where(openFull(auth.sessionIdHash))
      .limit(1);
    if (!row) throw unauthenticated();
    if (!row.draft || !row.fresh) throw draftExpired();
    return row.draft;
  }

  private async requireFullSession(tx: Tx, auth: AuthContext): Promise<void> {
    const rows = await tx
      .select({ idHash: sessions.idHash })
      .from(sessions)
      .where(openFull(auth.sessionIdHash))
      .for('update');
    if (rows.length !== 1) throw unauthenticated();
  }
}

/**
 * True while the session's draft authenticator is younger than `TOTP_REPLACEMENT_DRAFT_MS`, by the
 * wall clock at the moment the statement runs (not `now()`, which is the start of the
 * transaction and can predate a wait for locks).
 */
function draftIsFresh() {
  return sql<boolean>`${sessions.totpPendingStartedAt} > clock_timestamp() - make_interval(secs => ${
    TOTP_REPLACEMENT_DRAFT_MS / 1_000
  })`;
}
