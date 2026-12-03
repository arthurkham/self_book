# 15b: Review fixes

**Milestone:** M1 — local demo

**What to build:** Fixes from the pre-publication code review of 2026-12-03, before the first commit: everything that is a real security or correctness problem for the demo. Production hardening found by the same review went into the M2 tickets (see below).

**Blocked by:** 15a (Admin layout & IA pass)

**Status:** done (verified on the Mac 2026-12-03: `pnpm test`, `pnpm e2e`, manual check)

## Fixed

- [x] **Email snapshot per booking.** A guest typing someone else's phone could change that client's email, and later emails about the other person's bookings (e.g. a move) went to the guest. Now:
  - `bookings.client_email` (migration `0008`, filled from the client for existing bookings) is the only recipient of a booking's client emails;
  - guest booking: the booking stores what the form held (`NULL` if empty); the form never writes a card's email (not even a new card's: the phone may be someone else's) and never changes an existing card — the card's email is set by the admin only, so a manual booking's confirmation cannot go to a guest-supplied address;
  - admin booking: snapshot = the client's email; editing a client updates `client_email` of future `PENDING` / `CONFIRMED` bookings only when the address actually changes (like the name);
  - booking card shows where this visit's emails go when it differs from the card; the move dialog checks the booking's own email.
  - Phone ownership (SMS code) is out of scope.
- [x] **Local ports on loopback.** PostgreSQL, Mailpit and Caddy (and Caddy of the E2E stack) are published on `127.0.0.1` only.
- [x] **No PII in logs.** Unexpected errors are logged from an allowlist (`logging/safe-error.ts`: class, cause class, SQLSTATE, constraint, `at …` frames), never the message (Drizzle puts SQL params there, on later lines) or pg `detail`. Request logs: id, method and path only — no headers, no query string, booking public id masked.
- [x] **Guest picker race.** A late slots answer for a previous date can no longer replace the current date's times (requests aborted, superseded answers dropped, answer checked against the asked date).
- [x] **Late email jobs.** Workers skip a booking cancelled meanwhile; `booking.rescheduled` carries the booking `version` and is skipped after a later move.
- [x] **Buffer past midnight.** Busy ranges are read one day past the asked range, so a buffer running past midnight stays clear of the next day's blocks and bookings.
- [x] **Concurrent working-hours saves.** The master profile row is locked before the week is replaced.
- [x] **Queue start.** Startup waits for pg-boss up to `QUEUE_START_WAIT_SECONDS` (default 15). After that the API serves degraded; known gap of that mode: events of actions made before the queue runs are not enqueued (logged). No outbox in R1.
- [x] **Health probe.** Own pool (2 connections), `statement_timeout` 2 s on the database side, concurrent probes share one run.
- [x] **`cross-spawn`** (GHSA-ghv9-86vm-4v8m, critical, dev-only paths): pnpm override `>=7.1.0` (resolved 7.1.2); `pnpm audit` now reports 4 moderate, 0 critical.
- [x] Tests fixed after the first Mac run (2026-12-03): `safe-error` checks that `constraint` is absent; the redirect test no longer shares `owner@example.com` with the test admin and waits for both guest-booking emails before the move.
- [x] Also: `DB_CONNECT_TIMEOUT_MS` (default 3000; tests 10000) — the full suite timed out opening connections while ~30 PostgreSQL containers start.

## Moved to M2

- Expired sessions cleanup job → ticket 18.
- Anonymization also clears booking snapshots (`client_name`, `client_email`) → ticket 20.
- Server Compose publishing only the HTTPS proxy, explicit DB credentials, secure cookies → ticket 21.
- `pnpm audit` in CI, remaining moderate dev-only advisories (esbuild via drizzle-kit, glob / minimatch via Testcontainers and SWC CLI), images pinned by digest and Actions by SHA → ticket 22.

## Not done

- Faster monthly availability (grouping busy ranges by day): one master and tens of bookings a month — not a real cost.

## Verify on the Mac

- `pnpm install` (lockfile changed), `pnpm db:migrate`, `pnpm test`, `pnpm e2e`.
- Booking card of a booking whose email differs from the client card; move dialog "Send the client the new time".
- `/book`: switch dates quickly with DevTools network throttling — the times always belong to the date shown.
