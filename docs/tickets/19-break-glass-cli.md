# 19: Break-Glass CLI

**Milestone:** M2 — production (starts after the contract is signed)

**What to build:** When the admin has lost both password and phone, the developer runs an SSH-only CLI inside the API container to restore access.

**Blocked by:** 18 (Account recovery & sessions)

**Status:** ready-for-agent

- [ ] Sets a temporary password with a forced change at next login
- [ ] Resets TOTP and recovery codes; revokes all sessions
- [ ] Writes an `audit_logs` entry and emails an alert to the super admin and `SECURITY_ALERT_EMAIL` (spec §2.4, §2.5)
- [ ] Cancels a pending login email change, in the same transaction ([ADR-0005](../adr/0005-account-recovery-audit-and-alerts.md))
- [ ] Not reachable over HTTP
