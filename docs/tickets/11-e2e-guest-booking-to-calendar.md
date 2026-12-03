# 11: E2E: guest booking appears in the admin calendar

**Milestone:** M1 — local demo

**What to build:** An automated browser test proves the core path end to end: a guest books on the landing page and the booking appears in the admin calendar. It runs locally against the Compose stack and protects the demo from regressions; CI wiring comes in ticket 22.

**Blocked by:** 10 (Admin calendar)

**Status:** done (verified on the Mac 2026-11-27)

- [x] Playwright set up in the `e2e/` workspace package (Chromium); tests tagged by module (`@booking`, `@auth`)
- [x] The test runs against a fresh database: throwaway Compose project `selfbook-e2e` (`compose.e2e.yaml`), PostgreSQL in tmpfs, only Caddy published on :8090
- [x] Scenario: guest books a slot on a 360 px phone → admin logs in on desktop → badge shows 1 → booking card and calendar show the booking; plus an `@auth` sign-in test
- [x] One command runs the E2E suite locally: `pnpm e2e` (build, start, wait, test, always tear down)
