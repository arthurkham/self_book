# ADR-0004: Login stages and TOTP

- Status: Accepted
- Date: 2026-12-03

## Context

Ticket 17 makes two-factor login mandatory for the SUPER_ADMIN (spec §2.2–2.3): a forced password change, TOTP enrollment and recovery codes on the first login, a TOTP code on every login after that. Between the password and the full session the user is "half logged in", and that state has to be stored, limited in time and impossible to use for anything but the next step. The TOTP secret must be stored encrypted (spec §14). Local development, the laptop demo and the E2E suite also log in as the SUPER_ADMIN, and the demo is meant to show the real login, not a switched-off one.

## Decision

- **Stage on the server-side session.** `sessions.stage` is one of `PASSWORD_CHANGE`, `TOTP_SETUP`, `RECOVERY_CODES`, `TOTP_VERIFY`, `FULL`, on the existing `sid` cookie. No second cookie, no signed token: revocation stays "delete the row".
  - An unfinished session expires 15 minutes after the password check.
  - The guard requires `FULL` by default; an endpoint opts in to the stage it serves. Any other stage gets `401 STAGE_REQUIRED` with the current stage, so the client can open the right screen.
  - The stage at login is derived from the user: `must_change_password` → `PASSWORD_CHANGE`; no `totp_enabled_at` → `TOTP_SETUP`; otherwise `TOTP_VERIFY`, then `RECOVERY_CODES` if the current set was never confirmed.
  - Reaching `FULL` deletes the unfinished session and creates a new one (new `sid`, normal 7 / 30-day lifetime) in one transaction; the cookie is set after the commit. An old `sid` cannot finish the login twice.
  - **One lock per user.** Issuing a session after the password check, every step, recovery code issue and confirmation, and counting a wrong code run in a transaction that locks the user row (`FOR NO KEY UPDATE`) and re-checks inside it what was read before: the password hash, and the session's stage, expiry and wrong-code count. So a login verified against a password that was just changed gets no session, and only one set of recovery codes can be current. Confirming a set revokes the other sessions that wait for the same step. Argon2 runs outside the lock.
- **TOTP (RFC 6238):** HMAC-SHA-1, 6 digits, 30-second step, 160-bit secret in Base32 (RFC 4648, no padding); the previous, current and next step are accepted. Replay protection: a conditional `UPDATE … WHERE totp_last_step IS NULL OR totp_last_step < $step` that must change exactly one row. The code that confirms a new secret also counts as the second factor of that session.
- **Draft secret on the session.** `POST /auth/totp/setup/start` creates the draft once per unfinished session (`sessions.totp_pending_secret_enc`); repeated calls return the same `otpauth://` URI. It disappears with the session; expired unfinished sessions of the user are deleted on the next password check (general cleanup: ticket 18).
- **Field encryption:** AES-256-GCM, random 12-byte IV, 16-byte tag, stored as `vN:<base64(iv | ciphertext | tag)>`. Keys from `ENCRYPTION_KEYS=v1:<base64 32 bytes>[,v2:…]`: the highest version encrypts, the prefix selects the key to decrypt; a missing or malformed variable stops the API at start. The AAD binds a ciphertext to its field and owner — `totp:pending:<user_id>` and `totp:active:<user_id>` — so it cannot be copied between fields or users; activation re-encrypts the secret with the active AAD and a fresh IV. Old keys stay until no row uses them; there is no rotation CLI yet.
- **Recovery codes:** 8 codes of 10 Crockford Base32 characters (`xxxxx-xxxxx`, 50 bits each), each hashed with Argon2id and its own salt: 50 bits can be brute-forced offline from a leaked fast hash. A new set replaces the old one in one transaction and gets a `batch_id`; only the current `batch_id` can be confirmed, so a stale tab cannot confirm a replaced set. Login with a code is ticket 18.
- **Brute force:** 5 wrong codes delete the unfinished session (counter in `sessions.failed_attempts`); 10 attempts per IP and 20 wrong codes per user in 15 minutes over both TOTP endpoints, counted in memory (`@nestjs/throttler`, single API instance, spec §6). Several API instances would need a shared store for the two in-memory counters.
- **Passwords:** 12–256 code points after NFC normalization; not the current password, not the login email or its local part, not in the common-password list of `@zxcvbn-ts/language-common` (a dependency instead of a list file in the repository). No composition rules (NIST SP 800-63B). Hashes made before NFC are still verified as before until the next change; a refused login costs the same number of Argon2 verifications whether or not the email exists.
- **Bootstrap for local, demo and E2E:** `BOOTSTRAP_ADMIN_TOTP_SECRET` creates the SUPER_ADMIN with TOTP already enabled, no forced password change and recovery codes waived (`users.recovery_codes_waived_at`). It is accepted only with `APP_PROFILE` set to `local`, `demo` or `e2e`; with any other or no profile the API refuses to start. `pnpm totp` / `./scripts/demo.sh totp [--qr]` print the current code. Production sets `APP_PROFILE=production` and never this variable (ticket 21).

## Consequences

- One code path for every environment: the demo shows the real login with a code from a phone, and the E2E suite covers both the first login (through the UI, on an empty database) and the regular login.
- The migration deletes all sessions: a session opened before the update cannot become `FULL` by default.
- Existing installations go through the first-login wizard on the next login (their admin keeps the password); recreating the database lets the bootstrap create an already configured admin.
- New runtime dependencies: `otpauth` (API, scripts, E2E), `qrcode` (web, demo script) and `@zxcvbn-ts/language-common` (password list). No custom cryptography: AES-GCM and HMAC come from Node.js `crypto`.
