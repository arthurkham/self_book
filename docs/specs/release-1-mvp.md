# Release 1 — MVP Specification

Status: decisions final (grilling completed 2026-11-25; simplification review 2026-11-26)
Scope: single master / single salon per installation, no multi-tenancy. Sold turnkey, cloned and rebranded per client.

Stack: NestJS (apps/api) + Next.js (apps/web) + PostgreSQL (data + pg-boss job queue), Docker Compose on a single VPS behind Caddy. No Redis in R1 (ADR-0001).

---

## 0. Guiding principles

- **Per-client isolation.** Every external service and account is separate per client: Infisical org, Backblaze B2 bucket/key, SMTP, Sentry org, UptimeRobot account (plus a Cloudflare account once Turnstile is added). Nothing is shared between clients.
- **Core is never edited per client.** All customization lives in the client overlay repo (§13).
- **Boring by default.** No feature-flag system, no circuit breakers, no JWT, no Redis, no Turborepo, no central log stack in R1. Add complexity only when a concrete need appears.
- **Forward-compatible schema.** Tables needed by later releases (`master_profiles`, `booking_items`, PENDING status) exist from day one; R2 changes must be additive-only migrations.
- **Language.** Code, comments, commits and docs in English.

## 0.1 Delivery milestones

R1 is delivered in two milestones. M2 work starts only after a contract with the first client is signed.

**M1 — Local demo (laptop).** Goal: show the product to a prospective client and validate interest.

- Runs on the developer's laptop with one command (`./scripts/demo.sh`, only Docker needed): Docker Compose demo setup (own project `selfbook-demo` and database volume) (Caddy on `localhost`, web, api, PostgreSQL, Mailpit) with the same single-origin routing as production. Every port is published on `127.0.0.1` only (ticket 15b): the demo often runs on a cafe or client Wi-Fi.
- Demo data from a `seed:demo` script: salon profile, services, weekly schedule, sample bookings and clients.
- Config from a local gitignored `.env.demo` with demo-only values (never production secrets). No Infisical.
- Scope: landing + guest booking + confirmation page, admin login, calendar (desktop and mobile layouts, drag-and-drop), manual booking, time blocks, services, schedule, salon profile, client list with blocking, emails visible in Mailpit, one Playwright E2E test (guest books on landing → booking appears in the admin calendar) run locally.
- Two-factor login (ticket 17, delivered after M1) also runs in the demo: the demo admin is created with TOTP already enabled (`BOOTSTRAP_ADMIN_TOTP_SECRET`, profile `demo`, §2.2) and logs in with a code from a phone; `./scripts/demo.sh totp --qr` prepares the phone once.
- Not required for M1: forced password change, TOTP / recovery codes, password reset, Break-Glass, client anonymization/export, Infisical, Sentry, CI/CD, `deploy.sh`, backups, UptimeRobot, manuals.

**M2 — Production (after the contract).**

- Everything else in this spec: full security stack (§2), GDPR tooling (§12), Infisical (§14), Sentry (§16), monitoring (§17), CI/CD and deploy (§19), backups (§20), manuals (§21), E2E suite in CI.
- First deployed to the client's VPS and domain as a demo with demo data. Before go-live the database is recreated empty and the SUPER_ADMIN is bootstrapped from Infisical secrets.

---

## 1. Domain & routing

- Single origin per client: `https://<salon-domain>/` (landing), `/admin` (admin, same Next.js app), `/api` (NestJS). Path routing by Caddy.
- No CORS.
- CSP configured per path (strict for `/admin`, relaxed for landing — maps/social embeds).

## 2. Users, roles, authentication

### 2.1 Roles & permissions

- R1 has only `SUPER_ADMIN`.
- All R1 endpoints already carry `@RequirePermission(...)` decorators; the guard currently allows only SUPER_ADMIN.
- Deny by default: every route declares an access rule — `@Public()`, `@AuthenticatedOnly()` (any signed-in user, e.g. `me`) or `@RequirePermission(...)`. A route without one is rejected.
- SUPER_ADMIN is a flag on `users` (`is_super_admin`); a partial unique index allows at most one. R2 role tables are added alongside (additive).
- R2: configurable RBAC profiles (no migrations per change) + impersonation, delivered as additive-only migration.

### 2.2 Bootstrap and first login

- SUPER_ADMIN created from secrets `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` only if no SUPER_ADMIN exists. A `master_profiles` row is created with it.
- First login forces, in this order and without skipping: password change → TOTP enrollment → recovery codes (ticket 17, [ADR-0004](../adr/0004-login-stages-and-totp.md)). The stage is derived from the user on every login, so an interrupted wizard continues where it stopped (§2.3).
- **Password rules:** 12–256 Unicode code points after NFC normalization (as typed, before normalization, the API accepts up to 1024, both for a new password and at login); not the current password, not the login email or its part before `@` (case-insensitive), not in the common-password list of `@zxcvbn-ts/language-common` (MIT; its entries of 12+ characters, as shorter ones fail the length rule); no composition rules, no external breach lookups (NIST SP 800-63B). Hashes created before NFC normalization keep verifying until the next change. A changed password revokes the user's other sessions.
- **TOTP:** RFC 6238, HMAC-SHA-1, 6 digits, 30-second step, 160-bit secret in Base32; the previous, current and next step are accepted, a step at or before the last accepted one is refused (replay). The `otpauth://` URI uses the salon name (or `selfbook`) as issuer and the login email as account. The QR code is drawn in the browser; the URI is never logged.
- **Recovery codes:** 8 codes `xxxxx-xxxxx` (Crockford Base32, 50 bits), each hashed with Argon2id, shown once with copy / download `.txt` (salon name, login email, date and the codes); to finish, the user ticks "I saved the codes" and confirms the current set (`batch_id`). A new set replaces the previous one. Login with a recovery code and re-issuing codes from the settings: §2.4 (ticket 18).
- **Pre-configured admin for local, demo and E2E:** with `BOOTSTRAP_ADMIN_TOTP_SECRET` (Base32, 20 bytes) the bootstrap creates the admin with TOTP enabled, no forced password change and recovery codes waived. Allowed only with `APP_PROFILE` = `local`, `demo` or `e2e`; with another or no profile the API does not start. Production uses `APP_PROFILE=production` without the secret (ticket 21). `pnpm totp` and `./scripts/demo.sh totp [--qr]` print the current code.
- The login email is never shown publicly: the salon's public contact email is a separate field and may not equal the login email (validated on save, §9.3). By default the login email also receives booking notifications (§5.5); that is delivery, not publication.

### 2.3 Sessions (server-side, no JWT)

- One opaque cookie `sid` (256-bit random): `HttpOnly; Secure; SameSite=Strict; Path=/`.
- Table `sessions`: `id_hash`, `user_id`, `user_agent`, `ip`, `created_at`, `last_used_at` (updated at most once per minute), `expires_at`.
- Lifetime: 7 days idle, 30 days absolute.
- New `sid` issued on login and after TOTP verification (session fixation protection).
- **Login stages** (ticket 17): `sessions.stage` is `PASSWORD_CHANGE`, `TOTP_SETUP`, `RECOVERY_CODES`, `TOTP_VERIFY` or `FULL`. A session that is not `FULL` expires 15 minutes after the password check and reaches only the endpoints of its stage; every other endpoint answers `401 STAGE_REQUIRED` with the current stage. At login: `must_change_password` → `PASSWORD_CHANGE`; no TOTP yet → `TOTP_SETUP`; otherwise `TOTP_VERIFY`, then `RECOVERY_CODES` if the current set was never confirmed. Becoming `FULL` replaces the session with a new one (new `sid`, normal lifetime) in one transaction. Issuing a session, every step and every counted wrong code run under a lock of the user row and re-check the user and the session (stage, expiry, wrong-code limit) inside it. The TOTP code that confirms a new secret counts as the second factor of that session.
- **TOTP limits:** 5 wrong codes delete the unfinished session; 10 attempts per IP and 20 wrong codes per user in 15 minutes across both TOTP endpoints (`429`). Attempts still in flight count against the user limit. The per-IP and per-user counters live in memory (single API instance) and reset on restart.
- Auth API (`/api/auth`, contracts in `packages/contracts`): `POST /login`, `GET /me` (`{ stage }`; when `FULL` also `email`, `loginMethod` — `PASSWORD_TOTP` or `RECOVERY_CODE` — and `recoveryCodesLeft`), `POST /password` (the first-login step), `POST /password/change` (any `FULL` session, Settings › Security: `{ currentPassword, newPassword }`; a wrong current password is `VALIDATION_ERROR` on `currentPassword` / `WRONG_PASSWORD`, a rule broken by the new one on `newPassword`; answers `{ stage: 'FULL' }` and replaces the cookie), `POST /totp/setup/start` (returns the same draft `otpauthUri` within a session), `POST /totp/setup`, `POST /totp/verify`, `POST /recovery-codes/use` (a recovery code at `TOTP_VERIFY`), `GET /recovery-codes/status` (at `RECOVERY_CODES`: the saved set this session may confirm, and the owed renewal), `POST /recovery-codes`, `POST /recovery-codes/confirm` (`{ batchId, saved? }`), `POST /totp/replace/start` and `POST /totp/replace` (a new authenticator), `POST /recovery-codes/reissue`, `POST /logout`, `POST /logout-all` (any `FULL` session; revokes every session of the account). Errors: `STAGE_REQUIRED`, `INVALID_CODE`, `STALE_BATCH`, `DRAFT_EXPIRED`, `429`; a refused re-check is `VALIDATION_ERROR` on `currentPassword` / `code` (`WRONG_PASSWORD`, `WRONG_CODE`, `CODE_REQUIRED`). Responses that carry a secret or codes are `Cache-Control: no-store`.
- Migration `0009` deleted all sessions: a session opened before ticket 17 cannot become `FULL` by default.
- Every session records how it passed the second factor (`login_method`, and for `RECOVERY_CODE` the set it came from); it carries over to the `FULL` session. Sessions opened before migration `0011` count as `PASSWORD_TOTP`. Confirming a new authenticator makes the session a `PASSWORD_TOTP` one.
- Revocation = delete row. All other sessions revoked on: password change, authenticator replacement, recovery-code login. **All** sessions revoked on: password reset, confirmed login email change, "Log out everywhere", Break-Glass.
- Expired sessions (absolute or idle) are deleted by an hourly pg-boss job in bounded batches ([ADR-0005](../adr/0005-account-recovery-audit-and-alerts.md)).
- CSRF: `SameSite=Strict` + `Origin` header check on all state-changing requests (missing `Origin` is rejected).
- Login: generic `INVALID_CREDENTIALS` for unknown email and wrong password (same timing); rate limit 10 attempts per 15 min per client IP → 429. Client IP from `X-Forwarded-For` set by Caddy (the API trusts loopback/private proxies only).
- The `Secure` flag is controlled by `COOKIE_SECURE`: off only for local plain-http runs (`http://localhost:8080`, Safari drops `Secure` cookies there), always on in production.
- R1 UI (Settings › Security): "Log out everywhere" — a confirmation dialog, no password; it ends the current session too. Changing password or email requires the current password.
- **Re-checks in an open session:** 5 wrong checks in a row (current password and TOTP together, reset only when every factor of the action was right) delete the session; 10 wrong current-password checks per account in 15 minutes over all forms (`429`). Settings actions re-check under the user lock that the session still exists.
- Deferred to R2: sessions list UI, step-up re-authentication.

### 2.4 Recovery flows

Decisions and their reasons: [ADR-0005](../adr/0005-account-recovery-audit-and-alerts.md) (ticket 18).

- Ways back in: email reset; email reset + recovery code; password + recovery code; Break-Glass CLI.
- **Login with a recovery code** instead of TOTP: consumes the code, revokes the other sessions, alerts, and opens the panel with the number of codes left and a link to replace the authenticator. While a new set is not confirmed, a code opens stage `RECOVERY_CODES` instead (codes of the previous set before generation, only of the new set after it). A set no longer on the screen can be confirmed only in a session opened with one of its codes, while it has an unused code left. Case and hyphen are ignored, `O` = `0`, `I` / `L` = `1`.
- **Code limits:** 5 wrong codes (TOTP and recovery together) close an unfinished session; 20 per account in 15 minutes; recovery codes 5 attempts per IP in 15 minutes, TOTP keeps 10; one recovery check at a time per account; limits are checked before Argon2id. Input of the wrong shape counts only against the IP limit.
- **Replacing the authenticator:** current password, plus a current TOTP code unless the session was opened with a recovery code. The old authenticator works until the first code of the new one is verified (draft: 15 minutes). Activation voids the old secret and recovery codes, revokes the other sessions and continues at `RECOVERY_CODES`.
- **Re-issuing recovery codes:** after a current TOTP code, the session moves to `RECOVERY_CODES` until the new set is confirmed; the requirement survives the session.
- **Password reset by email:** the same answer for every address; random 32-byte token stored as SHA-256, 15 minutes, single use, issued by the mail worker and sent in the URL fragment. The new password follows §2.2; no automatic login; all sessions revoked; forced change cleared; TOTP and recovery codes unchanged. Limits: 5 requests per IP in 15 minutes; one accepted request per account in 5 minutes, never replacing a pending request or a valid link.
- **Password change in the settings:** the current password is checked again; other sessions revoked, the current one gets a new `sid` in the same session row (the login's absolute expiry is kept, a draft of a new authenticator is dropped), issued reset links stop working.
- **Login email change:** current password; the new address may not equal the public contact email; it takes effect when confirmed through a link sent to it (30 minutes, confirm button), which revokes all sessions and reset links. The old address is notified of the request and of the change. A pending change is cancelled from the settings and by every action that protects the account.
- Confirmation endpoints of emailed links: 10 attempts per IP in 15 minutes; tokens are kept out of logs and client telemetry.
- Break-Glass CLI: sets a temporary password, resets TOTP and recovery codes, revokes all sessions.

### 2.5 Audit and security alerts

- `audit_logs` in R1 for security events only (logins, recovery, break-glass, sessions revoked, sent security alerts, client anonymization, client block/unblock): type, time, user, target, IP, User-Agent and fixed technical fields; never emails, names, phones, block reasons, codes or tokens. Events of a state change commit with it. Kept 90 days (backup copies expire with the backups). Rate-limited requests and session housekeeping are not audited.
- Alert emails, in the admin language:

| Event                                                                      | Recipients                             |
| -------------------------------------------------------------------------- | -------------------------------------- |
| Recovery-code login, new authenticator, Break-Glass                        | Login email and `SECURITY_ALERT_EMAIL` |
| Password changed or reset, new codes confirmed after a re-issue            | Login email                            |
| Unfinished login closed after 5 wrong codes (one email per 15 minutes max) | Login email                            |
| Login email change requested or confirmed                                  | Previous login email                   |

- A failing mail system never blocks the action. Alerts are sent as one message per recipient and retried for about a day (only the recipient that did not get it is retried); one that cannot be queued or delivered is logged with the audit event id. The 15-minute limit counts sent emails, also after a mail outage (best effort if the database fails right after a send). SMTP errors are never stored in the queue or logged as they are (they name the recipient).
- `SECURITY_ALERT_EMAIL` is optional before production (ticket 21 requires it).
- R2: audit viewer UI + business audit.

## 3. Time & schedule

- Single salon timezone (salon setting, e.g. `Europe/Warsaw`). All instants stored as `timestamptz` in UTC. Working hours stored as local time + weekday.
- Slots computed on the backend; everything displayed in the salon TZ. Admin shows a warning banner if the browser TZ differs from the salon TZ.
- Schedule model (kept simple for people, decision of 2026-11-26):
  - Working hours: one "from–to" pair per weekday with a "working day" checkbox; an unchecked day is a day off. No breaks in R1. A fresh installation starts with Mon–Fri 09:00–18:00. Times are local, in 5-minute steps, within one day (up to 24:00, no crossing midnight).
  - The table stores intervals (`schedule_intervals`: weekday + local start/end), so several intervals per day (breaks) can be added later without a migration; the R1 API and UI allow exactly one per day. Saving the week locks the master profile row, so concurrent saves never mix two weeks (ticket 15b).
  - Days off: a list of dates (`days_off`) when the salon is closed (holidays, vacation), no custom hours. Not shown on the landing; guests simply see no free slots.
  - Ad-hoc time blocks: `timestamptz` range + comment, with `version` for optimistic locking.
- `master_profiles` table exists with one row linked to SUPER_ADMIN; schedules and bookings reference `master_profile_id`.

## 4. Services

- Fields: name/description as JSONB per locale (Polish name required, English optional — the landing falls back to Polish), `duration_min` (5–600), `buffer_after_min` (0–240), `price_minor` (integer, null exactly for `ON_REQUEST`; enforced by a DB check), `price_type` (`FIXED` | `FROM` | `ON_REQUEST`), `is_active` (temporarily hidden), `sort_order`, optional category.
- `service_categories` table (optional grouping, own `sort_order`).
- Ordering: drag-and-drop with mouse/keyboard on desktop, ↑ / ↓ buttons everywhere (touch devices use the buttons only); a new order is saved as a whole list in one transaction.
- Archive instead of delete; restoring puts the service at the end of the list.
- Hidden services (`is_active = false`) can still be booked by the admin from the calendar (ticket 14); archived ones cannot.
- Deleting a category that still has (non-archived) services is refused (`409 CATEGORY_NOT_EMPTY`) unless confirmed: the admin sees a dialog explaining the services will move to "No category"; on OK the API is called with `moveServices=true`. Empty categories are deleted right away.
- Landing price list: active, non-archived services grouped by category in display order, uncategorized last; price shown per `price_type` (`120 zł`, `od 120 zł`, "Cena do ustalenia") with duration.
- No service photos in R1.
- Single salon currency (default PLN).

## 5. Bookings

### 5.1 Data model

- `bookings`: `master_profile_id`, `client_id`, `created_by_user_id` (null for guest bookings), client name and email snapshots (`client_name`, `client_email`; see §5.5), `starts_at`, `ends_at`, `blocked_until` (= ends_at + buffer), `status`, `version` (optimistic locking), `public_id` (128-bit random, for guest confirmation page), `acknowledged_at`, `cancelled_at` / `cancelled_by` / `cancel_reason`, `privacy_accepted_at` + privacy policy version, comment.
- `booking_items`: booking → N services, each with name/duration/price snapshot. R1 UI allows exactly one service.
- Overlap protection: `EXCLUDE USING gist (master_profile_id WITH =, tstzrange(starts_at, blocked_until) WITH &&) WHERE status <> 'CANCELLED'` (btree_gist).
- Admin can set buffer to zero on a manual booking ("No buffer" checkbox; duration always comes from the service).
- Admin-created bookings: `created_by_user_id` set, `acknowledged_at` = creation time (never in the "new bookings" badge), no privacy consent fields. A booking in the past may be created as `COMPLETED`, `NO_SHOW` or `CONFIRMED`.

### 5.2 Statuses

- `PENDING`, `CONFIRMED`, `COMPLETED`, `NO_SHOW`, `CANCELLED`.
- Guest bookings are auto-`CONFIRMED` (PENDING reserved for a future manual-confirm mode).
- Only the admin changes statuses in R1.
- `COMPLETED` / `NO_SHOW` can be reverted to `CONFIRMED`. `CANCELLED` is terminal (optional cancel reason).
- `COMPLETED` / `NO_SHOW` can only be set once the visit has started (prevents marking a future visit by mistake); `CANCELLED` at any time.
- All statuses except `CANCELLED` block the slot.

### 5.3 Slot rules (salon settings, editable in admin)

- Slot step 15 min, minimum lead time 2 h, booking horizon 60 days.
- Service + buffer must end within a working interval, unless `allow_buffer_past_closing` (default off).
- Admin manual booking and drag-and-drop may bypass hours/lead time/horizon, never the DB constraint.
- Admin soft checks (manual booking, ticket 14; reused by move & resize, ticket 15): outside working hours, day off, overlapping a time block, in the past. Any of them → `409 NEEDS_CONFIRMATION` with the full list until the admin confirms (`acceptWarnings`); a booking in the past needs an explicit "I understand this booking is in the past" confirmation. Lead time, horizon, buffer past closing and the slot grid are silently ignored for the admin.

### 5.4 Concurrency

- No slot hold. DB constraint violation → `409 SLOT_TAKEN`; UI refreshes slots and keeps the form data.
- Stale admin edits → `409 STALE_VERSION`.

### 5.5 Notifications

- New booking: admin badge (unacknowledged bookings via `acknowledged_at`, polling) + email to master via the `booking.created` pg-boss event, published in the same transaction as the booking (subscribed queues `email.booking-created.master` / `.guest`, one per email so a failing guest address never re-sends the master's email).
- Master email (admin language): full booking with client name, phone, email and comment. Recipient: by default the admin's login email (one address for everything); with the salon setting "separate notification email" (`notifications.separateEmail` + `notifications.email`, never public) it goes to that mailbox instead.
- Admin-created bookings (ticket 14): no email to the master; the client gets the confirmation only when the form's "Send confirmation to the client" checkbox is checked — checked by default for a future booking when the client has an email, unchecked for a booking in the past. The `booking.created` payload carries optional `notifyMaster` / `notifyGuest` flags (missing = true).
- Moved booking (ticket 15): the `booking.rescheduled` event emails the client the old and new time with a new `.ics` when the move dialog's "Send the client the new time" checkbox is checked (default when the client has an email); never the master. Every `.ics` carries `SEQUENCE` = booking `version` with a stable `UID`, so calendar apps update the event.
- Guest: if an email was provided, confirmation email (landing language) with `.ics` attachment, link to the confirmation page and Reply-To = salon email (same `booking.created` event). No email is ever sent to an address the guest did not give.
- Recipient of every client email about a booking = that booking's `client_email` snapshot, never the client card (ticket 15b): the guest has not proven they own the phone, so typing someone else's number must not redirect emails about that person's bookings. Guest booking: what the form held (`NULL` if empty). Admin booking: the client card's email at that moment (only ever set by the admin). Booking card: shows where this visit's emails go when it differs from the card.
- Workers re-check the booking before every send attempt (ticket 15b): a booking cancelled meanwhile gets no email; a `booking.rescheduled` event carries the booking `version` after the move and is skipped when the booking was moved again since.
- Queue start (ticket 15b): the API serves requests only once pg-boss runs, waiting up to `QUEUE_START_WAIT_SECONDS` (default 15). If the wait runs out it serves anyway (degraded) and pg-boss keeps retrying; known gap of that mode: events of actions made before the queue runs are not enqueued (logged, emails not sent). No outbox in R1.
- Without SMTP configured, emails are skipped with a warning and health reports `mailer: degraded`; bookings are never affected.
- Reminder emails: R2.

## 6. Clients

- `clients`: `phone` in E.164 (libphonenumber, default region PL), nullable, unique when present; `name`; `email` (optional, nullable, not unique); `is_blocked`.
- Guest booking upserts the client by phone, but the form never writes a card's email and never changes an existing card (ticket 15b, phone ownership is not verified): a new card gets the name and phone only; an existing one stays as it is. The name and email the guest typed are stored on the booking only. The card's email is set by the admin (client edit, manual booking of a new client), so an admin booking's confirmation can never go to an address a guest supplied with someone else's phone.
- Admin manual booking: phone optional; autocomplete by name/phone; duplicate phone → `409 PHONE_TAKEN` (also looked up while typing via an exact `?phone=` query) with an option to select the existing client. Blocked clients can be booked manually (badge and reason shown); the per-phone limit applies to online bookings only. Client merge: R2.
- Admin edits a client's name, phone and email (ticket 14a) from the client card and the manual booking form; duplicate phone → `PHONE_TAKEN`. Renaming updates the name snapshot of future `PENDING` / `CONFIRMED` bookings only; the booking card shows "current name (booked as: old name)" when they differ. Changing the email likewise updates `client_email` of future `PENDING` / `CONFIRMED` bookings — only when the address actually changes.
- Blocking: super admin can block/unblock with a mandatory reason (shown on the client card with date and author); blocked guests see a neutral message. The client card also lists rejected online booking attempts (§8). Blocking does not cancel upcoming bookings (the block dialog shows how many there are).
- Admin client list: A–Z, 30 per page; search by name (case-insensitive) or phone digits (`600100` finds `+48 600 100 200`); the same endpoint serves manual-booking autocomplete (ticket 14).

## 7. Guest booking flow (landing)

- Form: service → slot → name, phone, optional email, comment (hint: no medical data), privacy consent checkbox.
- After booking → `/booking/<public_id>`:
  - Service, date/time (salon TZ), duration, price, address with map link, salon phone.
  - No guest name or phone shown.
  - "Add to calendar": `.ics` download (generated in-house) + Google Calendar link.
  - No online cancellation in R1: "To cancel or reschedule, call +48…". Self-service cancel link: R2.

## 8. Anti-spam

- IP rate limits (in-memory, single API instance; counters reset on restart, acceptable): at most 5 successful bookings per IP per hour, and at most 20 booking attempts per IP per hour (`@nestjs/throttler`) against brute force. Failed attempts (slot taken, form errors) do not use up the 5 bookings. IPs are never stored in the database.
- Per-phone limit of active future bookings (`PENDING` / `CONFIRMED`, starting in the future; salon setting, default 2). Checked inside the booking transaction after the client row is locked, so parallel bookings from one phone cannot exceed it.
- Honeypot field (`website`, hidden from people).
- `clients.is_blocked`: only the admin blocks/unblocks (no automatic blocking), with a mandatory reason (`blocked_at`, `blocked_reason`, `blocked_by_user_id`, ticket 12).
- Honeypot, blocked client and per-phone limit all get one neutral answer (`403 BOOKING_NOT_ALLOWED`, "we cannot accept this booking online, please call us"), so the response never reveals whether a phone number has bookings or is blocked.
- Rejections of known clients (`BLOCKED`, `PHONE_LIMIT`) are recorded in `booking_rejections` (client, reason, service, requested time) and shown on the client card; deleted with the client. Honeypot and IP-limit rejections are only logged (reason only, no PII).
- Cloudflare Turnstile: deferred until real spam appears (additive change).

## 9. Admin UI

### 9.1 Calendar

- FullCalendar Standard (MIT, v7: one `@fullcalendar/react` package with plugin subpaths, named timezones built in via the `temporal-polyfill` peer — no Luxon plugin) behind own `AdminCalendar` adapter. Customize only via options, render hooks and CSS variables; no forks/patches. Resource view library decision deferred to R2.
- The calendar is the admin home screen (`/admin` → `/admin/calendar`); view, date and the open booking live in the URL. Cancelled bookings are hidden unless "Show cancelled" is on.
- Opening a booking card marks the booking as seen (clears it from the new-bookings badge; the badge polls every 30 s).
- Day / Week / Month switcher on all devices.
- Desktop (day / week views): drag-and-drop move with a confirm dialog that previews soft-check warnings (§5.3) and offers to email the client the new time; conflict or stale version → revert + reload + toast. Bookings are not resized in R1 (a booking lasts as long as its service; extra time = a time block). Time blocks are dragged and resized, saved without a dialog. Only `PENDING` / `CONFIRMED` bookings that have not started can be moved, and never into the past.
- Mobile (< 768px): Day = time grid, Week = list by day (`listWeek`), Month = day cells with counts, tap → day. No drag-and-drop/resize. Create via tap on empty slot or FAB.
- "Move" button in the booking card (all devices) opens the same move dialog as dragging: new date + time with a live preview of warnings.

### 9.2 Responsiveness

- Daily-ops screens (calendar, booking card, status change, manual booking, time block) are mobile-first, tested at 360px.
- Settings screens (services, salon profile, schedule, security) are responsive without dedicated mobile layouts.
- Minimal PWA: manifest, icon, add to home screen. No offline, no push.

### 9.2.1 Look & components

- One neutral admin look for every client (the client's brand styles only the landing): admin design tokens in `components/admin/ui/tokens.scss`, a small own UI kit in `components/admin/ui` built on native elements and SCSS modules, no component library (ADR-0002, ADR-0003). Touch targets are 44px; a dev-only page `/admin/ui` shows every component.

### 9.3 Salon profile & settings

- `salon_settings`: a single row with one JSONB document validated by Zod (`SalonSettingsSchema` in contracts); every field has a default, so documents from older versions stay valid. Fields: name, description per locale, structured address (street, postal code, city, ISO country code), phone (E.164), email, links (website, Instagram, Facebook, TikTok, map), privacy policy text per locale, timezone, currency, slot rules, anti-spam limits, `allow_buffer_past_closing`, landing language, admin language, notifications (optional separate email for booking notifications, §5.5).
- The public contact `email` may not equal the SUPER_ADMIN's login email (trimmed, case-insensitive): saving it answers `400 VALIDATION_ERROR` on `email` (ticket 17). The separate notification address may equal it. An address saved before this rule stays on the landing until the next save.
- **Timezone (`Europe/Warsaw`) and currency (`PLN`) are fixed per installation:** shown read-only in the admin, never changed by the API; changed only by the developer directly in the database.
- `GET /api/salon/public` exposes only what the landing shows (no slot rules, no anti-spam limits, no notification address).
- Landing opening hours derived from the schedule.
- Landing pages are rendered on the server per request from a salon profile cached in the web server for 10 s: changes appear within about 10 seconds. No on-demand revalidation from the API. (Not build-time ISR: the image build must not depend on a running API.)

## 10. i18n

- next-intl with ICU plurals, Cyrillic-capable font from day one (Inter, self-hosted from npm).
- R1 ships PL + EN. Landing and admin languages are separate salon settings; the public site and `/admin` have separate root layouts, each using its own language. No locale in URLs.
- Localized content (services, salon description) stored as JSONB per locale.
- RU / UA later (~1 day each).

## 11. Landing & SEO

- Logo, hero, colors: static overlay theme files.
- SEO meta + JSON-LD `BeautySalon`.
- `/privacy` page (text from salon profile; EN template in overlay while the salon has no text of its own).
- Texts typed in the admin (description, privacy policy) are plain text: blank lines separate paragraphs; no HTML or Markdown is interpreted.

## 12. Privacy (GDPR / RODO)

- Consent checkbox on booking: `privacy_accepted_at` + policy version (first 12 hex characters of the SHA-256 of the exact policy text shown to the guest, so editing the policy changes the version automatically).
- Comment field hint: no medical data.
- Client anonymize button (audit-logged); also clears the `client_name` / `client_email` snapshots of the client's bookings.
- Client data export as JSON.
- No trackers, no cookie banner (only the strictly necessary `sid` cookie in admin).
- Logs never contain PII (§16).

## 13. Client customization (overlay)

- Separate repo per client: `selfbook-client-<slug>` containing `landing.config.ts`, `theme.css` (tokens), `assets/`. Custom React blocks in the overlay are deferred until a client needs one.
- Pinned to a core git tag. Core ships a block library (selected and ordered via `landing.config.ts`) + default overlay.
- Overlay selection: `OVERLAY_PATH` (folder inside `apps/web`, default `overlays/default`) for local builds; in Docker the build arg `OVERLAY_DIR` (folder in the build context) is copied to `apps/web/overlays/active`.
- The overlay's `landing.config.ts` implements the `LandingConfig` contract: block ids from the core library (R1 so far: `hero`, `about`, `services`, `contact`; later tickets add hours and booking), logo, hero image, privacy template.
- Per-client landing differences live here, not in feature flags.

## 14. Configuration & secrets

- No feature-flag system. Business toggles → `salon_settings`; infra toggles → presence of env keys/secrets (e.g. Sentry DSN). A future `enabled_modules` setting may gate R3/R4 modules.
- Secrets in Infisical Cloud (EU), separate free-tier org per client, created by Artur.
- Ownership handover: invite client as Admin → remove Artur → rotate all secrets.
- Field encryption: AES-256-GCM (random 12-byte IV, 16-byte tag), stored as `vN:<base64(iv | ciphertext | tag)>`; keys from `ENCRYPTION_KEYS=v1:<base64 32 bytes>[,v2:…]`, the highest version encrypts, the prefix picks the key to decrypt; the API does not start without valid keys. The AAD binds each value to its field and owner (`totp:pending:<user_id>`, `totp:active:<user_id>`). R1 encrypts TOTP secrets. Rotation: add a version, keep old keys while any row uses them; rotation CLI deferred.
- `APP_PROFILE` (`local`, `demo`, `e2e`, `production`) names the deployment; it gates `BOOTSTRAP_ADMIN_TOTP_SECRET` (§2.2).

## 15. External integrations

- Email: generic SMTP via nodemailer (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `MAIL_FROM`); pg-boss jobs with exponential backoff (booking emails: 5 attempts: 30 s, 1, 2, 4 min; security alerts: about a day, §2.5); Mailpit in dev and demo. No `SMTP_HOST` = email off (infra toggle by key presence).
- Every outbound call has an explicit timeout (SMTP 10s). No circuit breaker library.

## 16. Logging & error tracking

- pino JSON to stdout via `nestjs-pino`.
- `request_id` generated by the API (pino-http), returned to the client on errors.
- Redaction: phone, email, name, `cookie`, `authorization`, passwords, TOTP codes.
- Request logs hold only id, method and URL path: no headers, no query string (client search `?q=` holds names and phones), booking public ids masked as `:publicId` (ticket 15b).
- Unexpected errors are logged from an allowlist (`logging/safe-error.ts`): error class, cause class, SQLSTATE, constraint name and stack frames. Never the message or pg `detail`: Drizzle puts SQL parameters into the message, pg puts row values into `detail`.
- Docker `json-file` log driver with rotation (`max-size: 10m`, `max-file: 5`). No central log stack.
- Sentry mandatory in API and Next.js: free Developer plan, EU region, `sendDefaultPii: false`, separate org per client created at onboarding. SDK is a no-op without DSN (dev).
- No custom 5xx email alerts.

## 17. Health checks & monitoring

- `GET /api/health/live` — process alive, no dependencies (Docker healthcheck).
- `GET /api/health/system` — overall `ok` | `degraded` | `down` (503 on down):

| Module   | Check                                        | Failure  |
| -------- | -------------------------------------------- | -------- |
| `db`     | `SELECT 1` + all migrations applied          | down     |
| `mailer` | SMTP `verify()` (cached 5 min) + failed jobs | degraded |
| `backup` | last successful backup older than 26 h       | degraded |
| `disk`   | free space < 10%                             | degraded |

- Public response: overall status only. Per-module details only for an authenticated admin.
- The probe cannot starve the app of database connections (ticket 15b): own pool of 2 connections, PostgreSQL `statement_timeout` 2 s on probe queries (a timed-out probe frees its connection), concurrent calls share one run.
- Backup script writes to `backup_runs` (time, size, result, verified flag).
- External monitoring: UptimeRobot (free plan) on `/api/health/system`, separate account per client, email alerts.
- `degraded` does not fail a deploy; `down` does.

## 18. Repository & tooling

- pnpm workspaces: `apps/api`, `apps/web`, `packages/contracts` (Zod schemas shared by API and web). API request validation uses NestJS 12 built-in Standard Schema validation (`@Body({ schema })` / `@Query` / `@Param` + global `StandardSchemaValidationPipe`); no `nestjs-zod`. Validation errors are mapped to the common `ApiError` shape (`VALIDATION_ERROR` + field paths). Web forms use the same schemas via `zodResolver`. Shared `tsconfig.base.json`, ESLint and Prettier config at the repo root. No Turborepo and no OpenAPI generation in R1 (add when a concrete need appears).
- `docs/` — `specs/`, `adr/`, `manuals/`. `.local-notes/` gitignored.
- Drizzle ORM; drizzle-kit SQL migrations + hand-written SQL migrations for EXCLUDE / btree_gist.

## 19. CI/CD & deploy

- GitHub Actions → images in GHCR tagged by version and SHA.
- `deploy.sh` (`set -euo pipefail`):
  1. Pre-deploy `pg_dump` via `compose exec`.
  2. Migrate container (skipped with `--rollback`).
  3. `up --wait` + poll `/api/health/system` up to 60s → auto-rollback on failure.
  4. Keep the last 3 images.
- Caddy maintenance page: 503 + `Retry-After`.
- Migrations follow expand → contract.
- CI runs `pnpm audit`; container images pinned by digest and GitHub Actions by commit SHA, updated through reviewed dependency PRs (ticket 22).
- 5–15s downtime acceptable; no blue-green.

## 20. Backups

- Nightly `pg_dump -Fc`. Before encryption the dump is verified by restoring it into a temporary database on the VPS (`pg_restore`); the result is recorded in `backup_runs`.
- Then encrypted with `age` (only the public key is on the VPS; the private key is kept off the VPS) and uploaded to Backblaze B2 free tier.
- Bucket per client; VPS key has `writeFiles` only.
- Retention: single prefix, 30 days, one B2 lifecycle rule.
- Full drill (download → decrypt → restore) is manual and quarterly, following the backup & restore manual.
- Email alerts on failure; health `backup` degraded if the last verified backup is older than 26 h.
- All B2 caps set to $0 + own 8 GB warning.

## 21. Manuals shipped with R1 (English)

1. Anti-spam & limits
2. Security (bootstrap, TOTP, recovery, Break-Glass)
3. Client setup & prerequisites (purchases, provider recommendations, SMTP + SPF/DKIM/DMARC, Sentry, UptimeRobot, Infisical, B2 — all per-client accounts)
4. Managing services
5. New client onboarding (overlay)
6. Ownership handover
7. Deploy & rollback
8. Backup & restore (incl. quarterly restore drill, cleaning old backups, B2 caps/lifecycle setup, emergency restore cap)
9. Privacy & GDPR

Translations after R2.

---

## Deferred to R2+

- Configurable RBAC profiles, impersonation
- Sessions list UI, step-up re-authentication
- Audit log viewer, business audit
- Client merge
- Separate permission for booking in the past (`booking:create:past`) for staff without admin rights
- Guest self-service cancel/reschedule link, reminder emails
- Per-master personal notification email (multi-master): a short email "procedure X at time Y" without client data, in addition to the salon's notification mailbox
- Calendar resource view (multi-master) library choice
- Manual-confirm booking mode (PENDING)
- Service photos
- Featured services (`is_featured`)
- RU / UA locales
- Manual translations
- Cloudflare Turnstile (when real spam appears)
- Custom React blocks in client overlays
- Encryption key rotation CLI
- On-demand ISR revalidation
- Redis, Turborepo, OpenAPI generation (only when a concrete need appears)
