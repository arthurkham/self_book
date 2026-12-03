# 18: Account recovery & sessions

**Milestone:** M2 — production (starts after the contract is signed)

**What to build:** The admin can regain access after losing the password or the phone, can log out everywhere, and every security event is recorded and alerted.

**Blocked by:** 17 (First-login hardening), 09 (Booking notifications)

**Status:** ready-for-agent

- [ ] Password reset by email: always a generic response, 32-byte random token stored as SHA-256, 15-minute TTL, single use; reset revokes all sessions (spec §2.4)
- [ ] Login with a recovery code instead of TOTP; consumed codes cannot be reused
- [ ] "Log out everywhere"; changing password or email requires the current password (spec §2.3)
- [ ] Other sessions are revoked on password change, TOTP reset and recovery-code login
- [ ] `audit_logs` for security events: logins, recovery, sessions revoked, client block / unblock (spec §2.5)
- [ ] Alert email to the super admin and `SECURITY_ALERT_EMAIL` on recovery-code use
- [ ] Recovery endpoints are rate-limited
- [ ] Expired sessions are deleted by a periodic pg-boss job (bounded batch, by `expires_at`, idle-expired included), so IP / User-Agent of abandoned sessions do not stay in the database (review of 2026-12-03, ticket 15b)
