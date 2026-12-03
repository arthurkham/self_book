# 16: Demo package

**Milestone:** M1 — local demo

**What to build:** Artur starts the demo on the laptop with one command from a clean checkout, with realistic data, and walks a prospective client through the product.

**Blocked by:** 08 (Anti-spam), 09 (Booking notifications), 11 (E2E: guest booking appears in the admin calendar), 15b (Review fixes)

**Status:** ready-for-agent

- [x] `seed:demo` script: salon profile, services in PL and EN, weekly schedule, bookings across two past weeks, the current week and two next weeks (past bookings in every status), clients incl. a blocked one with refused attempts, time blocks, a day off (`pnpm seed:demo [--reset]`, done 2026-11-27)
- [ ] `.env.demo.example` with demo-only values; `.env.demo` is gitignored and never holds production secrets (spec §0.1)
- [ ] README "Run the demo": prerequisites, start, reset demo data, admin login, Mailpit URL, showing the mobile layout via browser DevTools
- [ ] Demo walkthrough checklist (landing → booking → email → calendar → manual booking → move)
- [ ] E2E test from ticket 11 passes against the demo stack
- [ ] After this ticket the repository is initialized with git (decision of 2026-11-26)
