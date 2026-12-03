# 18: Account recovery & sessions

**Milestone:** M2 — production (starts after the contract is signed)

**What to build:** The admin can regain access after losing the password or the phone, can log out everywhere, and every security event is recorded and alerted.

**Blocked by:** 17 (First-login hardening), 09 (Booking notifications)

**Status:** ready-for-agent

- [ ] Password reset by email: always a generic response, 32-byte random token stored as SHA-256, 15-minute TTL, single use; reset revokes all sessions (spec §2.4)
- [ ] Login with a recovery code instead of TOTP (stage `TOTP_VERIFY`, Argon2id check over the current set); consumed codes cannot be reused; the login revokes other sessions and sends the alert below
- [ ] Re-issuing recovery codes from the settings (after a TOTP check), with the same `batch_id` confirmation as in ticket 17
- [ ] Changing the login email from the settings, with the reverse check of ticket 17: the new login email may not equal the salon's public contact email
- [ ] "Log out everywhere"; changing password (rules of ticket 17) or email requires the current password (spec §2.3)
- [ ] Other sessions are revoked on password change, TOTP reset and recovery-code login
- [ ] `audit_logs` for security events: logins, wrong TOTP codes, recovery, sessions revoked, client block / unblock (spec §2.5)
- [ ] Alert email to the super admin and `SECURITY_ALERT_EMAIL` on recovery-code use
- [ ] Recovery endpoints are rate-limited
- [ ] Expired sessions are deleted by a periodic pg-boss job (bounded batch, by `expires_at`, idle-expired included), so IP / User-Agent of abandoned sessions and draft TOTP secrets of unfinished ones do not stay in the database (review of 2026-12-03, ticket 15b; ticket 17 already deletes a user's expired unfinished sessions on their next login)
