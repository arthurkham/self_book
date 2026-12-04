# ADR-0005: Account recovery, security audit and alerts

- Status: Accepted
- Date: 2026-12-04

## Context

Ticket 18 lets the SUPER_ADMIN get back in after losing the password or the phone, change the login email and log out everywhere, and makes every security event recorded and reported (spec §2.3–2.5). The recovery paths are the weakest way into the account, they must keep working when email does not, and an admin who lost the phone must not need the developer while a recovery code is left. The decisions below cover the whole ticket; the delivery table at the end says which pull request implements what.

## Decision

### Login with a recovery code

- A recovery code can replace the TOTP code at stage `TOTP_VERIFY`. It opens the panel at once, shows how many codes are left and links to "Change authenticator". The login consumes the code, revokes the other sessions and sends an alert. The session remembers that it was opened with a recovery code, and with which set.
- **While a new set waits for confirmation**, a valid recovery code opens stage `RECOVERY_CODES` instead of the panel. Before a new set is generated, any unused code of the previous set is accepted; after it is generated, only unused codes of the new set. The wizard can generate a new set without TOTP. The code used to log in stays consumed.
- Confirming a set whose codes are no longer on the screen is possible only in a session opened with a code of that very set, and only while the set has an unused code left: the wizard offers "Confirm the saved set" (with the number of codes left, without showing them) next to "Generate a new set". After a TOTP login, a code of an earlier set or the last code of the current set, only generation is offered. The server compares the `batch_id` of the request with the set the session was opened with and with the current set in the database. A set that is shown is confirmed only by the session that issued it: issuing stores its `batch_id` on the session (`issued_recovery_batch_id`), and the plain confirmation compares against it under the user lock, so a client cannot confirm a set it was not shown by leaving out "saved" or by naming another session's `batch_id`.
- **Input:** case and hyphen are ignored, `O` reads as `0`, `I` and `L` as `1`. Input of the wrong shape is refused before any Argon2id work.

### Replacing the authenticator and re-issuing codes

- Replacing the authenticator from a session opened with a recovery code asks for the current password only (the server reads the login method from the session). From a session opened with TOTP it asks for the current password and a code of the current authenticator.
- The old authenticator keeps working until the first code of the new one is verified; leaving the wizard earlier changes nothing. The draft of the new secret lives 15 minutes, after that the password and the other checks are required again. The age is checked again inside the activating transaction with the locks held, by the wall clock at that moment, so a request that waited for the lock cannot activate a draft that expired meanwhile.
- Verification activates the new secret, voids the old one and the previous recovery codes, revokes the other sessions and moves the current session to `RECOVERY_CODES`, in one transaction. It is audited and sends one alert, at activation.
- Re-issuing recovery codes from the settings starts with a code of the current authenticator, moves the current session to `RECOVERY_CODES` and records that a new set is owed. That requirement is stored apart from the session, so confirming the old `batch_id` cannot finish a re-issue. Other sessions are not revoked.
- Both end the same way as on the first login (ADR-0004): save the new set, confirm its `batch_id`, get a new `FULL` session. If the session expires first, the next login returns to `RECOVERY_CODES`. The restriction starts only once the admin explicitly starts a replacement or a re-issue.
- The owed renewal is stored on the user with the time it started (`recovery_codes_renewal_required_at`) and its reason. While it is owed, only a set created after that time can be confirmed: a set this session just issued by its `batch_id`, or a saved set under the rules above. Confirming clears it in the same transaction. The renewal mark and the `created_at` of a new set are both taken with `clock_timestamp()` while the user lock is held (not `now()`, the start of the transaction), so their order is the order of the changes even when a request waited long for the lock. The confirmed set of a re-issue sends the alert; the set that follows a new authenticator does not, because activation already did.
- A confirmed new authenticator makes the session a TOTP login: the recovery-code banner ends, and a later replacement asks for a code of the new app again.

### Passwords

- **Reset by email:** the rules of ticket 17 apply to the new password; no automatic login; all sessions are revoked and a forced password change is cleared; TOTP and recovery codes stay as they are.
- **Change in the settings:** the other sessions (unfinished ones too) are revoked, the current one gets a new `sid`, reset links already issued stop working.
  - Only the current password is re-checked in R1 (a TOTP code is left for R2); the limits are those of the other re-checks. A wrong password is counted on the session; a new password that breaks the rules (ticket 17, same as the current one) is a field error and is not counted. Argon2id of the new password runs before the user lock; under it the user, the session and the password hash are checked again.
  - The new `sid` replaces the old one in the same session row, so the absolute expiry of the login (30 days) is not extended, the login method and the browser stay, idle time and the count of wrong re-checks start over, and a draft of a new authenticator is dropped (the new `sid` cannot confirm it). The old `sid` stops working at once.
  - Audited as `auth.password.changed` with `source: 'SETTINGS'`; the alert `PASSWORD_CHANGED` goes to the login email only.

### Changing the login email

- The admin enters the new address and the current password. The address may not equal the salon's public contact email. A link goes to the new address, a notice to the old one; a new request replaces the previous link.
- The old address stays in force (login, password reset, security alerts, booking emails without a separate mailbox) until the link is confirmed. The link lives 30 minutes and opens a page with a confirm button, so a mail scanner cannot apply the change by opening it. Confirmation re-checks the public email, changes the address, consumes the link, voids reset links, revokes **all** sessions and notifies the old address, in one transaction. The link never creates a session.
- A pending change is cancelled by the "Cancel" button in the settings and by every action that protects the account: a password change or a completed reset (not merely requesting one), a recovery-code login, activation of a new authenticator, "Log out everywhere", Break-Glass (ticket 19). Cancellation shares the transaction of the action; confirmation takes the same user lock and checks the request again. There is no "this was not me" link in R1.
- If SMTP is not configured or the link email cannot be queued, the request is refused with a clear error and does not take effect.

### Emailed links

- The worker creates the token, right before sending: the pg-boss job carries only the request id, the request row stores the SHA-256 of a random 32-byte token and its expiry, and the raw token exists only in the worker's memory until it is handed to SMTP. Password reset links live 15 minutes, email confirmation links 30, from the moment of issue. The email is sent after the commit.
- A retry issues a new token and replaces the hash: if SMTP accepted the first message without acknowledging it, the admin may get two and only the latest link works. The request has its own 15-minute processing deadline; the worker skips requests that are consumed, cancelled, replaced or expired.
- The token travels in the URL fragment (`#token=…`), which is not sent to the server when the page is opened. When the page posts it to the confirmation endpoint, it is kept out of request-body logs and client telemetry.
- **Public reset request:** always the same answer and never waits for SMTP. At most 5 requests per IP in 15 minutes (`429`), counted before the account is looked up. Per account at most one accepted request in 5 minutes, and a request never replaces a pending one or a link that is still valid: otherwise a stranger could keep voiding the owner's link. Checked under the user lock. If reset by email is unavailable for the whole installation, every address gets the same message saying so; a failure to queue for one account keeps the generic answer and is logged. A link already issued keeps working while mail is down.
- Confirmation endpoints: 10 attempts per IP in 15 minutes.

### Limits on codes and password checks

| Scope                    | Rule                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------- |
| Unfinished login session | 5 wrong codes in total (TOTP and recovery) close it.                                     |
| Account, codes           | 20 wrong codes in total in 15 minutes; checks in flight hold a place until they succeed. |
| IP                       | Recovery codes: 5 attempts in 15 minutes. TOTP keeps its own limit of 10.                |
| Recovery code checks     | One at a time per account; limits are checked before Argon2id.                           |
| Open session, re-checks  | 5 wrong checks in a row (current password and TOTP together) delete the session.         |
| Account, password checks | 10 wrong current-password checks in 15 minutes over all forms and sessions.              |

- Exceeding a limit answers `429` without checking anything and does not count against the session. With the IP limit of TOTP used up, a recovery code still works; with the account limit used up, neither does until there is room again.
- Recovery input of the wrong shape counts against the IP limit like any attempt on that endpoint, but not against the session or the account. That includes empty and over-long input: the request schema takes any string (the HTTP body limit bounds the size) and the shape is judged after the IP count.
- In an open session the counter resets only after every factor the action requires was right; a right password with a wrong TOTP code is one failure. Deleting the session and its audit event share a transaction. Before changing anything, settings actions check under the user lock that the session is still there.

### Log out everywhere

Revokes every session of the account, the current one and unfinished ones included, after a confirmation dialog that says so; no password, so the admin can cut off a lost device even without remembering it. Revocation, cancellation of a pending email change and the audit event share one transaction. Other devices lose access with their next API request.

### Audit log

- `audit_logs`: event type, time, user id if known, target type and id, IP, User-Agent (at most 512 characters) and a few technical fields fixed per event type. Never emails, names, phones, block reasons, codes or tokens. A login with an unknown email has no user id.
- An event of a state change is written in its transaction. An event without one (a refused password) is written on its own; a failed write is logged and does not change the answer.
- Rate-limited (`429`) requests are not audited. Neither is the housekeeping of sessions: replacing the previous session of a browser at login and deleting expired ones. A right password is recorded (`auth.login.password_accepted`) apart from a completed login (`auth.login.succeeded`). A session that returns to the codes step from the settings (new authenticator, re-issue) was logged in already: confirming its set records `auth.recovery_codes.confirmed` but no second login (`sessions.recovery_step_reentry`).
- Sent security alerts are recorded too, with the event they were about.
- Events are kept 90 days from the time they happened; backup copies expire with the backups. No viewer before R2.

### Cleanup

The pg-boss job `maintenance.cleanup` runs hourly and deletes expired sessions (absolute or idle) and audit events older than 90 days. The two are separate and bounded (batches of 1000, at most 20 batches of each per run), so a backlog or a failure of one does not hold back the other.

### Security alerts

| Event                                                                                  | Recipients                             |
| -------------------------------------------------------------------------------------- | -------------------------------------- |
| Recovery-code login, new authenticator, Break-Glass                                    | Login email and `SECURITY_ALERT_EMAIL` |
| Password changed, reset completed, new codes confirmed after a separate re-issue       | Login email                            |
| Unfinished login closed after 5 wrong codes (at most one email per account per 15 min) | Login email                            |
| Login email change requested or confirmed                                              | The previous login email               |

- Written in the admin language. Closing a session during a re-check in an open panel is audited, not emailed. The advice of the closed-login alert is to sign in and change the password under Settings › Security › Password; the password-changed alert tells the owner to contact the person who maintains the panel.
- Alerts never block the protective action. The job is published in the action's transaction inside a savepoint; if that fails, the action still commits and the miss is logged with the audit event id. The job carries ids, not addresses; the recipient is read when the email is sent.
- The limit on closed-login alerts counts emails, so it is applied at delivery: every closed login queues a job, and the worker skips it if an alert of that kind was accepted by SMTP in the last 15 minutes (recorded as `auth.security_alert.sent`). Alerts waiting out a mail outage therefore end in one email. One worker takes one job at a time (single API instance).
- An alert goes out as one message per recipient (the login address, and `SECURITY_ALERT_EMAIL` for the alerts that have it): SMTP may accept one address and refuse the other, and nodemailer then resolves. Each accepted message is recorded as `auth.security_alert.sent` with the recipient role (`LOGIN` or `SECURITY_CONTACT`, never the address); a retry skips the roles already recorded, and a refused recipient fails the job so only that one is retried.
- That limit is best effort when the database fails between the email and its record: the failed write is logged, and the next alert can be sent within the 15 minutes. Sending and recording cannot commit together, and an extra alert is the safer side of that trade than a missing one.
- SMTP errors are logged with their class and codes only, without the stack: their text comes from the mail server and names the recipient.
- SMTP errors name the recipient and pg-boss stores what a worker throws, so the worker logs the safe fields (class, error and SMTP codes, event id) and throws an error that carries only the event id.
- Delivery is retried for about a day (30 retries, pauses doubling from 30 s to at most 1 h); giving up is logged with the event id, and a configured mailer with failed alert jobs shows as degraded in health. The daily retry applies to alerts only; emails with links follow their own deadlines.
- `SECURITY_ALERT_EMAIL` arrives with the first alert addressed to it and is optional until production, where ticket 21 requires it.

## Delivery

| PR  | Scope                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------- |
| 1   | `audit_logs`, audit of logins and client blocks, cleanup, alert delivery (closed login), Security tab, log out everywhere |
| 2   | Recovery-code login, authenticator replacement, re-issue and confirmation of codes, limits, `SECURITY_ALERT_EMAIL`        |
| 3   | Password change in the settings, reset by email, tokens issued by the worker, reset limits                                |
| 4   | Login email change and cancellation of a pending change from every protective action                                      |

## Consequences

- A lost phone is recoverable without the developer as long as one recovery code is left; Break-Glass (ticket 19) stays for the case where nothing else works.
- Email problems delay alerts and links but never block logging out, changing a password or logging in with a recovery code.
- Limit counters live in memory (single API instance, ADR-0004).
- IP addresses and User-Agents stay at most 90 days in the audit log of the working database; expired sessions disappear within the hour (later only while a backlog drains).
