// Cross-module events (spec §3: async communication via the job queue). Publishers enqueue an
// event inside their own transaction; every queue subscribed to it receives a job.

/** A booking was created (guest or admin). Payload: `BookingCreatedEvent`. */
export const BOOKING_CREATED = 'booking.created';

export interface BookingCreatedEvent {
  bookingId: string;
  /** Email the master; missing = true (guest bookings, jobs queued before ticket 14). */
  notifyMaster?: boolean;
  /** Email the client if they have an email; missing = true. */
  notifyGuest?: boolean;
}

/** An admin moved a booking (ticket 15). Payload: `BookingRescheduledEvent`. */
export const BOOKING_RESCHEDULED = 'booking.rescheduled';

export interface BookingRescheduledEvent {
  bookingId: string;
  /** The time before the move (UTC ISO), shown in the email as "was". */
  previousStartsAt: string;
  previousEndsAt: string;
  /** Email the client the new time if they have an email. */
  notifyGuest: boolean;
  /**
   * Booking version after this move (ticket 15b): a later move supersedes the email. Missing in
   * jobs queued before 15b.
   */
  version?: number;
}

/**
 * What an alert is about (ADR-0005): an unfinished login closed after wrong codes, a login with a
 * recovery code, a new authenticator, a new set of recovery codes confirmed after a re-issue, a
 * password changed in the settings.
 */
export type SecurityAlertKind =
  | 'LOGIN_SESSION_CLOSED'
  | 'RECOVERY_CODE_LOGIN'
  | 'AUTHENTICATOR_REPLACED'
  | 'RECOVERY_CODES_REISSUED'
  | 'PASSWORD_CHANGED';

/** A security event the account owner must hear about (ADR-0005). Payload: `SecurityAlertEvent`. */
/** Who an alert email goes to: the account's login address, or `SECURITY_ALERT_EMAIL`. */
export type AlertRecipientRole = 'LOGIN' | 'SECURITY_CONTACT';

export const SECURITY_ALERT = 'security.alert';

export interface SecurityAlertEvent {
  /** Id of the `audit_logs` row, used to trace a delivery that failed. */
  eventId: string;
  kind: SecurityAlertKind;
  /** The recipient is looked up when the email is sent: no address in the job. */
  userId: string;
  occurredAt: string;
}
