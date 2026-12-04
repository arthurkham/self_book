# 17: First-login hardening

**Milestone:** M2 — production (started before the contract: no external services needed)

**What to build:** On first login the SUPER_ADMIN is forced to change the password, enroll TOTP and save recovery codes. From then on every login requires a TOTP code.

**Blocked by:** 02 (Admin login)

**Status:** done (verified on the Mac 2026-12-04, PR #8)

Design: [ADR-0004](../adr/0004-login-stages-and-totp.md), spec §2.2, §2.3, §9.3, §14.

## Acceptance criteria

### Data and configuration

- [x] Migration `0009` (additive): `sessions.stage` (no default), `sessions.failed_attempts`, `sessions.totp_pending_secret_enc`; `users.totp_secret_enc`, `users.totp_enabled_at`, `users.totp_last_step`, `users.recovery_codes_confirmed_batch_id`, `users.recovery_codes_waived_at`; table `recovery_codes` (`user_id`, `batch_id`, `code_hash`, `created_at`, `used_at`). It deletes all existing sessions; existing users keep their password and `must_change_password`.
- [x] `ENCRYPTION_KEYS` parsed and validated at start (Base64, unique versions, 32-byte keys); AES-256-GCM with field AAD `totp:pending:<user_id>` / `totp:active:<user_id>`
- [x] `APP_PROFILE` and `BOOTSTRAP_ADMIN_TOTP_SECRET` (Base32, 20 bytes); the secret only with `local` / `demo` / `e2e`, otherwise the API does not start

### Login stages

- [x] `POST /auth/login` creates a session in the stage derived from the user (§2.3), with a new `sid`; expired unfinished sessions of the user are deleted first
- [x] The guard requires `FULL` unless the endpoint allows the session's stage; otherwise `401 STAGE_REQUIRED` with `details.stage`
- [x] Unfinished sessions expire 15 minutes after the password check
- [x] Reaching `FULL` replaces the session with a new one (new `sid`, normal lifetime) in one transaction; the cookie is set after the commit
- [x] `GET /auth/me`: `{ stage }`, plus `email` when `FULL`; `no-store`

### Steps

- [x] `POST /auth/password` (stage `PASSWORD_CHANGE`): NFC, 12–256 code points, not the current password, not the email or its local part, not in the common-password list; in one transaction: new hash, `must_change_password = false`, other sessions revoked, stage `TOTP_SETUP`
- [x] `POST /auth/totp/setup/start` (stage `TOTP_SETUP`): creates the draft secret once per session, returns the same `otpauthUri` on every call, `no-store`
- [x] `POST /auth/totp/setup` (stage `TOTP_SETUP`): a valid code activates the secret (re-encrypted with the active AAD), sets `totp_enabled_at` and `totp_last_step`, drops the draft and moves to `RECOVERY_CODES`, in one transaction
- [x] `POST /auth/totp/verify` (stage `TOTP_VERIFY`): valid code → `FULL`, or `RECOVERY_CODES` if the current set was never confirmed
- [x] Replay protection: conditional update of `totp_last_step` that must change exactly one row
- [x] Limits: 5 wrong codes delete the session; 10 attempts per IP and 20 wrong codes per user in 15 minutes over both TOTP endpoints (`429`)
- [x] `POST /auth/recovery-codes` (stage `RECOVERY_CODES`): new set of 8 codes (Crockford Base32 `xxxxx-xxxxx`, Argon2id each) with a `batch_id`, replacing the previous set, plus the salon name and login email for the file; `no-store`
- [x] `POST /auth/recovery-codes/confirm` (stage `RECOVERY_CODES`): only the current `batch_id` (`409 STALE_BATCH` otherwise) → `FULL`
- [x] Bootstrap with `BOOTSTRAP_ADMIN_TOTP_SECRET`: admin with active TOTP, `must_change_password = false`, `recovery_codes_waived_at` set; a warning in the log when such an admin is created (never the secret)
- [x] Saving salon settings rejects a public contact email equal to the admin's login email (`400` on `email`)
- [x] No secret, URI or code in logs

### UI

- [x] `/admin/login`: password, then "code from the app" when the stage is `TOTP_VERIFY`
- [x] `/admin/setup`: step 1 new password (twice), step 2 QR + manual key + code, step 3 recovery codes (copy, download `.txt` with salon name, login email and date, an "I saved the codes" checkbox before finishing, "Get a new set" while the codes are on screen (after a reload the button is "Generate codes", which also replaces the previous set, but the screen does not warn about it)), "Log out" on every step; admin UI kit, admin language, 360 px
- [x] One stage → screen table (`lib/login-stage.ts`) used by the server pages and the client forms; `429` keeps the step and shows the limit message

### Dev, demo, E2E

- [x] `pnpm totp` and `./scripts/demo.sh totp [--qr]` (profiles `local` / `demo` / `e2e` only; QR only on an interactive terminal); the code and QR work only for an admin created with that `BOOTSTRAP_ADMIN_TOTP_SECRET`, not for one who enrolled through the wizard
- [x] Compose: `ENCRYPTION_KEYS`, `APP_PROFILE`, `BOOTSTRAP_ADMIN_TOTP_SECRET` passed to the API and the demo seed; the E2E stack runs without the bootstrap secret
- [x] E2E: a `setup` project goes through the first login in the UI (password, TOTP from the manual key, recovery codes); the regular login in a fresh context rejects a wrong code and accepts a code of a later step; the other tests and `adminApi()` reuse its `storageState` (not committed, not uploaded)
- [x] `./scripts/demo.sh e2e` skips the first-login test and logs in with the password and secret from `.env.demo`, so it supports only a demo whose admin was created with them (not an updated installation that kept its data and went through the wizard)
- [x] README and the demo walkthrough: what happens after updating an existing installation, `pnpm totp`, the demo QR, the login with a code

### Verification before merge

- [x] `pnpm test` and `pnpm e2e` green; both paths checked through the UI: first login on an empty database, regular login of a configured admin
