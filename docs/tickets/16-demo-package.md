# 16: Demo package

**Milestone:** M1 — local demo

**What to build:** Artur starts the demo on the laptop with one command from a clean checkout, with realistic data, and walks a prospective client through the product.

**Blocked by:** 08 (Anti-spam), 09 (Booking notifications), 11 (E2E: guest booking appears in the admin calendar), 15b (Review fixes)

**Status:** in-review (code done 2026-12-03, awaiting verification on the Mac)

- [x] `seed:demo` script: salon profile, services in PL and EN, weekly schedule, bookings across two past weeks, the current week and two next weeks (past bookings in every status), clients incl. a blocked one with refused attempts, time blocks, a day off (`pnpm seed:demo [--reset]`, done 2026-11-27)
- [x] `./scripts/demo.sh` (needs only Docker; `pnpm demo` as a shortcut): own Compose project `selfbook-demo` with its own database volume, builds and starts the stack, waits for health, fills an empty database (one-shot `seed-demo` service in `compose.demo.yaml`), keeps existing data on a restart; `reset` replaces the business data, `down [-v]` stops (and deletes the demo data); a taken port is named with the command that stops its owner
- [x] `.env.demo.example` with demo-only values (`demo@studio-anna.example` / `demo-password-2026`); `.env.demo` is gitignored and never holds production secrets (spec §0.1)
- [x] README "Run the demo": prerequisites, start, reset demo data, admin login, Mailpit URL, showing the mobile layout via browser DevTools
- [x] Demo walkthrough checklist (landing → booking → email → calendar → manual booking → move): [`docs/manuals/demo-walkthrough.md`](../manuals/demo-walkthrough.md)
- [ ] E2E suite passes against the seeded demo (`./scripts/demo.sh e2e`); the tests no longer assume an empty database (badge count, salon profile, a date past the seeded bookings)
- [ ] Verified on the Mac: a restart keeps a booking made during the showing; `reset` restores the original demo data
- [x] The repository is initialized with git (done 2026-12-03, before this ticket)
