import type { LoginMethod, LoginStage, RecoveryCodesRenewal } from '@selfbook/contracts';

import type { RequestMeta } from '../common/request-meta';
import type { AlertRecipientRole, SecurityAlertEvent } from '../queue/events';

type Target<T extends string> = { type: T; id: string };

/** Actions in an open session that check a factor again (spec §2.3). */
export type RecheckAction =
  'TOTP_REPLACE_START' | 'TOTP_REPLACE' | 'RECOVERY_CODES_REISSUE' | 'PASSWORD_CHANGE';

/**
 * Security events (spec §2.5, ADR-0005). Each type lists the only technical fields it may carry:
 * never emails, names, phones, block reasons, codes or tokens.
 */
export type AuditEvent =
  /** Wrong password or unknown email; `userId` stays null for an unknown email. */
  | { type: 'auth.login.password_rejected' }
  /** The password was right; `stage` is what the login still needs. */
  | { type: 'auth.login.password_accepted'; details: { stage: LoginStage } }
  /** The login is complete: the session became `FULL`. */
  | { type: 'auth.login.succeeded'; details: { fromStage: LoginStage; loginMethod: LoginMethod } }
  | { type: 'auth.totp.rejected'; details: { stage: LoginStage; failedAttempts: number } }
  | { type: 'auth.totp.enabled' }
  /** A recovery code replaced the TOTP code at login; `codesLeft`: unused codes of its set. */
  | {
      type: 'auth.recovery_code.used';
      target: Target<'recovery_code_batch'>;
      details: {
        nextStage: LoginStage;
        codesLeft: number;
        revokedSessions: number;
        alertQueued: boolean;
      };
    }
  /** A wrong or already used recovery code at login (not a malformed one). */
  | { type: 'auth.recovery_code.rejected'; details: { stage: LoginStage; failedAttempts: number } }
  /** A factor checked again in an open session was wrong. */
  | {
      type: 'auth.recheck.rejected';
      details: {
        action: RecheckAction;
        wrong: ('PASSWORD' | 'TOTP')[];
        failedRechecks: number;
      };
    }
  /** The checks of a replacement passed: a draft secret of the new authenticator exists. */
  | { type: 'auth.totp.replacement_started' }
  /** The new authenticator is active; old secret, recovery codes and other sessions are gone. */
  | { type: 'auth.totp.replaced'; details: { revokedSessions: number; alertQueued: boolean } }
  /** The admin asked for a new set of recovery codes; the session waits at `RECOVERY_CODES`. */
  | { type: 'auth.recovery_codes.reissue_started' }
  /** An unfinished login was deleted after too many wrong codes. */
  | { type: 'auth.login_session.closed'; details: { reason: 'WRONG_CODES'; alertQueued: boolean } }
  | {
      type: 'auth.password.changed';
      details:
        | { source: 'FIRST_LOGIN'; revokedSessions: number }
        /** Changed in Settings › Security; `alertQueued`: the email to the login address. */
        | { source: 'SETTINGS'; revokedSessions: number; alertQueued: boolean };
    }
  | { type: 'auth.recovery_codes.issued'; target: Target<'recovery_code_batch'> }
  /**
   * `revokedSessions`: other logins that waited for the same step and were deleted. `saved`: the
   * set the session was opened with, confirmed without being shown. `renewal`: the renewal this
   * confirmation finished, if any; `alertQueued` only for a re-issue.
   */
  | {
      type: 'auth.recovery_codes.confirmed';
      target: Target<'recovery_code_batch'>;
      details: {
        revokedSessions: number;
        saved: boolean;
        renewal: RecoveryCodesRenewal | null;
        alertQueued?: boolean;
      };
    }
  /**
   * A security alert email was accepted by SMTP for one recipient; the target is the event it was
   * about. One row per recipient: a retry skips the recipients that already have one.
   */
  | {
      type: 'auth.security_alert.sent';
      target: Target<'audit_log'>;
      details: { kind: SecurityAlertEvent['kind']; recipient: AlertRecipientRole };
    }
  | {
      type: 'auth.sessions.revoked';
      details: { reason: 'LOGOUT' | 'LOGOUT_ALL' | 'WRONG_RECHECKS'; revokedSessions: number };
    }
  | { type: 'client.blocked'; target: Target<'client'> }
  | { type: 'client.unblocked'; target: Target<'client'> };

export type AuditEntry = AuditEvent & {
  /** Set when the id is needed before the row is written (it goes into an alert job). */
  id?: string;
  /** The account the event belongs to (for client events: who did it). */
  userId: string | null;
  meta: RequestMeta;
};
