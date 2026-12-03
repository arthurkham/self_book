# Changelog

All notable changes of the product. Versions follow `vX.Y.Z` tags on `main` (CLAUDE.md §1, rule 5);
client overlays pin these tags. Each release also has auto-generated notes listing its pull
requests on the GitHub Releases page.

## v0.1.0 — 2026-12-03

Release 1, milestone M1: the local demo on a laptop (spec §0.1, tickets 01–16). Not a production
release: the security stack, backups, monitoring and deployment come with M2.

### Guest side

- Salon landing page (PL / EN), server-rendered, with services, prices, opening hours and
  contact; per-client look through overlays.
- Guest booking on `/book`: service → month calendar of free dates → time → details; slots
  computed on the server in the salon timezone; double bookings impossible (database
  constraint).
- Confirmation page with `.ics` and Google Calendar link; optional confirmation email.
- Anti-spam: honeypot, limits per IP and per phone, blocked clients with a neutral message.

### Admin

- Login with server-side sessions.
- Calendar (day / week / month, desktop and phone), "new bookings" badge, booking card with
  statuses, manual bookings with soft warnings, moving bookings (drag and drop or form) with an
  optional email to the client, time blocks.
- Clients: search, history, editing, blocking with a reason and refused online attempts.
- Services and categories, salon profile, working hours and days off, booking rules.
- Admin UI kit with design tokens and Sass styles; its component showcase `/admin/ui` is
  available in development only (404 in the Docker stack and the demo).

### Platform

- NestJS API + Next.js web + PostgreSQL, pg-boss job queue, email via SMTP (Mailpit locally),
  health checks, structured logs without personal data.
- Unit, integration (Testcontainers) and Playwright E2E tests; GitHub Actions CI on every pull
  request.
- Laptop demo in one command: `./scripts/demo.sh` with realistic demo data and a showing
  walkthrough (`docs/manuals/demo-walkthrough.md`).
