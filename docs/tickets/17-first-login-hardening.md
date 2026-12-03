# 17: First-login hardening

**Milestone:** M2 — production (starts after the contract is signed)

**What to build:** On first login the SUPER_ADMIN is forced to change the password, enroll TOTP and save recovery codes. From then on every login requires a TOTP code.

**Blocked by:** 02 (Admin login)

**Status:** ready-for-agent

- [ ] Forced password change on first login (spec §2.2)
- [ ] TOTP (RFC 6238) enrollment via QR code; the secret is stored with AES-256-GCM, key version prefixed in the ciphertext (`v1:`), keys from `ENCRYPTION_KEYS` (spec §14)
- [ ] 8 single-use recovery codes, stored hashed and shown once
- [ ] TOTP required on every login; a new `sid` is issued after TOTP verification (spec §2.3)
- [ ] Saving salon settings rejects a public contact email equal to the admin's login email (the login email is never public, spec §2.2)
- [ ] Tests for enrollment, login with TOTP, wrong code and recovery-code generation
