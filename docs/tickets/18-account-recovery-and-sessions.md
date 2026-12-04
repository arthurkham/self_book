# 18: Account recovery & sessions

**Milestone:** M2 — production (starts after the contract is signed)

**What to build:** The admin can regain access after losing the password or the phone, can log out everywhere, and every security event is recorded and alerted.

**Blocked by:** 17 (First-login hardening), 09 (Booking notifications)

**Status:** in progress (PR 2 of 4)

Design: [ADR-0005](../adr/0005-account-recovery-audit-and-alerts.md), spec §2.3–2.5.

Four pull requests, in this order, each from `dev` after the previous one is merged. Each adds a complete scenario with API, UI and tests; races are tested in the PR that introduces the state change. The ticket is closed after PR 4 and the end-to-end scenario below.

## PR 1: foundation

- [x] Migration `0010` (additive): `audit_logs`
- [x] Audit of logins (refused and accepted password, wrong TOTP codes, closed login sessions, completed logins), first-login steps, revoked sessions, client block / unblock; nothing personal in the events (spec §2.5)
- [x] "Log out everywhere" (`POST /api/auth/logout-all`) revokes every session including the current one; Settings › Security tab with a confirmation dialog
- [x] Alert delivery: an alert never fails the protective action, is retried for about a day, a miss is logged with the event id; failed alert jobs degrade the `mailer` health check. First alert: an unfinished login closed after 5 wrong codes (at most one per account per 15 minutes)
- [x] Hourly pg-boss cleanup, bounded batches: expired sessions (absolute and idle, with their IP, User-Agent and draft TOTP secrets) and, separately, audit events older than 90 days

## PR 2: second factor

- [x] Login with a recovery code instead of TOTP (stage `TOTP_VERIFY`); consumed codes cannot be reused, also by two parallel requests; revokes other sessions, alerts, shows the codes left
- [x] Replacing the authenticator; the last recovery code is enough to start it
- [x] Re-issuing recovery codes from the settings; confirming a saved set after a recovery-code login; a stale `batch_id` is refused; the wizard resumes after a lost session
- [x] Limits for codes and for re-checks in an open session; wrong checks in an open panel close the session
- [x] `SECURITY_ALERT_EMAIL` and alerts for recovery-code login, new authenticator and confirmed re-issue

## PR 3a: password change

- [x] Changing the password in the settings (rules of ticket 17, current password), with the re-checks of PR 2; the other sessions are revoked and this one gets a new `sid` that keeps the login's absolute expiry; a draft of a new authenticator is dropped
- [x] Alert `PASSWORD_CHANGED` to the login email, and the new wording of the closed-login alert (change the password under Settings › Security › Password)

## PR 3b: password reset by email

- [ ] Reset by email: generic answer, token issued by the worker, 15 minutes, single use, revokes all sessions
- [ ] Reset limits: parallel requests create one email within the pause; a repeated public request does not void a valid link
- [ ] The password change in the settings closes an open reset request (`VOIDED`) and records it in `auth.password.changed` (`closedResetRequest`)
- [ ] Both races after a password change in the settings: if the change finished first, a queued job no longer issues a token, and a link already delivered is refused (a `VOIDED` row alone is not enough)
- [ ] The `PASSWORD_CHANGED` email gets the "Nie pamiętam hasła" advice together with the link on the login page
- [ ] The delivery of `PASSWORD_RESET` is recorded as `auth.security_alert.sent` with the role `LOGIN`; refusals go to the technical log

## PR 4: login email

- [ ] Changing the login email from the settings, confirmed through a link to the new address; it may not equal the salon's public contact email; notices to the previous address
- [ ] Cancelling a pending change: the button, and every protective action; if the action commits first the confirmation is refused, otherwise the new address takes effect and all sessions and reset links are revoked

## Closing the ticket

- [ ] End to end: the admin logs in with the last recovery code, binds a new authenticator, saves the new set and then logs in with a confirmed new email
