import type { LoginStage } from '@selfbook/contracts';

import type { RequestMeta } from '../common/request-meta';
import type { SecurityAlertEvent } from '../queue/events';

type Target<T extends string> = { type: T; id: string };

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
  | { type: 'auth.login.succeeded'; details: { fromStage: LoginStage } }
  | { type: 'auth.totp.rejected'; details: { stage: LoginStage; failedAttempts: number } }
  | { type: 'auth.totp.enabled' }
  /** An unfinished login was deleted after too many wrong codes. */
  | { type: 'auth.login_session.closed'; details: { reason: 'WRONG_CODES'; alertQueued: boolean } }
  | { type: 'auth.password.changed'; details: { source: 'FIRST_LOGIN'; revokedSessions: number } }
  | { type: 'auth.recovery_codes.issued'; target: Target<'recovery_code_batch'> }
  /** `revokedSessions`: other logins that waited for the same step and were deleted. */
  | {
      type: 'auth.recovery_codes.confirmed';
      target: Target<'recovery_code_batch'>;
      details: { revokedSessions: number };
    }
  /** A security alert email was accepted by SMTP; the target is the event it was about. */
  | {
      type: 'auth.security_alert.sent';
      target: Target<'audit_log'>;
      details: { kind: SecurityAlertEvent['kind'] };
    }
  | {
      type: 'auth.sessions.revoked';
      details: { reason: 'LOGOUT' | 'LOGOUT_ALL'; revokedSessions: number };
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
