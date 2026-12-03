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
import { and, count, eq, isNull, lt, or, sql } from 'drizzle-orm';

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
import { type IssuedSession, type SessionMeta, SessionService } from './session.service';
import { generateTotpSecret, matchTotpStep, totpUri } from './totp';
import { TOTP_SESSION_FAILURE_LIMIT, TotpLimits } from './totp-limits';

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

/** The session was deleted after too many wrong codes: the controller clears the cookie. */
export class SessionClosedException extends UnauthorizedException {
  constructor() {
    super({ code: AuthErrorCode.Unauthenticated, message: 'Too many wrong codes, log in again' });
  }
}

/**
 * Login and its stages (spec §2.2–2.3, ADR-0004): password, forced password change, TOTP
 * enrollment, recovery codes, TOTP on every later login. Every step checks the session's stage
 * again inside its transaction, so parallel requests cannot skip or repeat a step.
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
  ) {}

  /**
   * Email + password. Unknown email and wrong password produce the same error and take the same
   * time (anti-enumeration). Creates a session (new token every time) in the stage the user
   * needs next.
   */
  async login(
    input: LoginRequest,
    meta: SessionMeta,
  ): Promise<StepResult & { session: IssuedSession }> {
    const [user] = await this.db.select().from(users).where(eq(users.email, input.email)).limit(1);
    const valid = user
      ? await this.passwords.verifyTyped(user.passwordHash, input.password)
      : await this.passwords.verifyAgainstDummy(input.password);
    if (!user || !valid) throw invalidCredentials();

    await this.sessions.deleteExpiredUnfinished(user.id);
    const stage = stageAtLogin(user);
    const session = await this.sessions.create(user.id, meta, stage);
    return { stage, session };
  }

  /** Stage `PASSWORD_CHANGE`: sets the new password and revokes the user's other sessions. */
  async changePassword(auth: AuthContext, newPassword: string): Promise<StepResult> {
    const user = await this.user(auth.userId);
    const problem: PasswordProblem | null =
      passwordProblem(newPassword, user.email) ??
      ((await this.passwords.verifyTyped(user.passwordHash, newPassword))
        ? 'SAME_AS_CURRENT'
        : null);
    if (problem) throw validationException([{ message: problem, path: ['newPassword'] }]);

    const passwordHash = await this.passwords.hash(normalizePassword(newPassword));
    const next: LoginStage = user.totpEnabledAt ? 'TOTP_VERIFY' : 'TOTP_SETUP';
    await this.db.transaction(async (tx) => {
      const moved = await tx
        .update(sessions)
        .set({ stage: next })
        .where(and(eq(sessions.idHash, auth.sessionIdHash), eq(sessions.stage, 'PASSWORD_CHANGE')))
        .returning({ idHash: sessions.idHash });
      if (moved.length !== 1) throw unauthenticated();
      await tx
        .update(users)
        .set({ passwordHash, mustChangePassword: false })
        .where(eq(users.id, user.id));
      await this.sessions.revokeOthers(tx, user.id, auth.sessionIdHash);
    });
    return { stage: next };
  }

  /**
   * Stage `TOTP_SETUP`: the draft secret of this session as an `otpauth://` URI. The first call
   * creates it; later calls (also parallel ones) return the same one.
   */
  async startTotpSetup(auth: AuthContext): Promise<{ otpauthUri: string }> {
    const aad = totpAad.pending(auth.userId);
    await this.db
      .update(sessions)
      .set({ totpPendingSecretEnc: this.encryption.encrypt(generateTotpSecret(), aad) })
      .where(and(eq(sessions.idHash, auth.sessionIdHash), isNull(sessions.totpPendingSecretEnc)));
    const secret = this.encryption.decrypt(await this.pendingSecret(auth), aad);
    const issuer = (await this.salon.get()).name.trim() || 'selfbook';
    return { otpauthUri: totpUri(secret, issuer, auth.email) };
  }

  /**
   * Stage `TOTP_SETUP`: a valid code activates the draft secret. The code also counts as the
   * second factor of this login, so its step is stored as used.
   */
  async confirmTotpSetup(auth: AuthContext, code: string, ip: string): Promise<StepResult> {
    const now = this.clock.now();
    this.limits.attempt(ip, auth.userId, now);
    const secret = this.encryption.decrypt(
      await this.pendingSecret(auth),
      totpAad.pending(auth.userId),
    );
    const step = matchTotpStep(secret, code, now);
    if (step === null) return this.wrongCode(auth, now);

    await this.db.transaction(async (tx) => {
      const moved = await tx
        .update(sessions)
        .set({ stage: 'RECOVERY_CODES', totpPendingSecretEnc: null, failedAttempts: 0 })
        .where(and(eq(sessions.idHash, auth.sessionIdHash), eq(sessions.stage, 'TOTP_SETUP')))
        .returning({ idHash: sessions.idHash });
      if (moved.length !== 1) throw unauthenticated();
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
    });
    return { stage: 'RECOVERY_CODES' };
  }

  /**
   * Stage `TOTP_VERIFY`: the code of the active secret. A step at or before the last accepted one
   * is a replay. Finishes the login, or moves on to `RECOVERY_CODES` if the current set was
   * never confirmed.
   */
  async verifyTotp(auth: AuthContext, code: string, ip: string): Promise<StepResult> {
    const now = this.clock.now();
    this.limits.attempt(ip, auth.userId, now);
    const user = await this.user(auth.userId);
    if (!user.totpSecretEnc) throw unauthenticated();
    const secret = this.encryption.decrypt(user.totpSecretEnc, totpAad.active(user.id));
    const step = matchTotpStep(secret, code, now);
    if (step === null) return this.wrongCode(auth, now);

    const codesDone = await this.recoveryCodesDone(user);
    const result = await this.db.transaction(async (tx): Promise<StepResult | null> => {
      const accepted = await tx
        .update(users)
        .set({ totpLastStep: step })
        .where(
          and(eq(users.id, user.id), or(isNull(users.totpLastStep), lt(users.totpLastStep, step))),
        )
        .returning({ id: users.id });
      if (accepted.length !== 1) return null; // replay: rolled back below as a wrong code
      if (!codesDone) {
        const moved = await tx
          .update(sessions)
          .set({ stage: 'RECOVERY_CODES', failedAttempts: 0 })
          .where(and(eq(sessions.idHash, auth.sessionIdHash), eq(sessions.stage, 'TOTP_VERIFY')))
          .returning({ idHash: sessions.idHash });
        if (moved.length !== 1) throw unauthenticated();
        return { stage: 'RECOVERY_CODES' };
      }
      const session = await this.sessions.promote(tx, auth.sessionIdHash, user.id);
      if (!session) throw unauthenticated();
      return { stage: 'FULL', session };
    });
    return result ?? this.wrongCode(auth, now);
  }

  /**
   * Stage `RECOVERY_CODES`: a new set of 8 codes, replacing any previous set of the user. Shown
   * once; only Argon2id hashes are stored.
   */
  async issueRecoveryCodes(auth: AuthContext): Promise<RecoveryCodesResponse> {
    const codes = generateRecoveryCodes();
    const hashes = await Promise.all(codes.map((c) => this.passwords.hash(c.replace('-', ''))));
    const batchId = randomUUID();
    await this.db.transaction(async (tx) => {
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, auth.userId));
      await tx
        .insert(recoveryCodes)
        .values(hashes.map((codeHash) => ({ userId: auth.userId, batchId, codeHash })));
    });
    return { batchId, codes };
  }

  /** Stage `RECOVERY_CODES`: confirms the set that is current now and finishes the login. */
  async confirmRecoveryCodes(auth: AuthContext, batchId: string): Promise<StepResult> {
    return this.db.transaction(async (tx) => {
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
      const session = await this.sessions.promote(tx, auth.sessionIdHash, auth.userId);
      if (!session) throw unauthenticated();
      return { stage: 'FULL' as const, session };
    });
  }

  /**
   * A wrong code: counts against the user's limit and the session's; the 5th wrong code in a
   * session deletes it. Never logs the code.
   */
  private async wrongCode(auth: AuthContext, now: number): Promise<never> {
    this.limits.failed(auth.userId, now);
    const [row] = await this.db
      .update(sessions)
      .set({ failedAttempts: sql`${sessions.failedAttempts} + 1` })
      .where(eq(sessions.idHash, auth.sessionIdHash))
      .returning({ failedAttempts: sessions.failedAttempts });
    this.logger.warn(`Wrong TOTP code (stage ${auth.stage})`);
    if (!row || row.failedAttempts >= TOTP_SESSION_FAILURE_LIMIT) {
      await this.sessions.revoke(auth.sessionIdHash);
      throw new SessionClosedException();
    }
    throw new UnauthorizedException({ code: AuthErrorCode.InvalidCode, message: 'Wrong code' });
  }

  /** Recovery codes are done when waived (pre-configured admin) or the current set is confirmed. */
  private async recoveryCodesDone(user: UserRow): Promise<boolean> {
    if (user.recoveryCodesWaivedAt) return true;
    if (!user.recoveryCodesConfirmedBatchId) return false;
    const [{ n } = { n: 0 }] = await this.db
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

  private async pendingSecret(auth: AuthContext): Promise<string> {
    const [row] = await this.db
      .select({ secret: sessions.totpPendingSecretEnc, stage: sessions.stage })
      .from(sessions)
      .where(eq(sessions.idHash, auth.sessionIdHash))
      .limit(1);
    if (!row || row.stage !== 'TOTP_SETUP' || !row.secret) throw unauthenticated();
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
