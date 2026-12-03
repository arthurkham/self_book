# 08: Anti-spam

**Milestone:** M1 — local demo

**What to build:** Abusive or automated booking attempts are stopped while normal guests are unaffected. Blocked clients see a neutral message.

**Blocked by:** 07 (Guest books a slot)

**Status:** done (verified on the Mac 2026-11-27)

- [x] IP rate limits (spec §8): 5 successful bookings per hour (in-memory `BookingIpLimiter`; failed attempts give their place back) + 20 attempts per hour (`@nestjs/throttler`)
- [x] Per-phone limit of active future bookings (`PENDING`/`CONFIRMED`), read from salon settings (default 2); checked after the client row is locked, so parallel bookings cannot exceed it
- [x] Honeypot field (`website`); filled submissions are rejected without revealing why
- [x] Booking by a client with `is_blocked = true` is rejected with a neutral message; honeypot, blocked and per-phone refusals all answer `403 BOOKING_NOT_ALLOWED`
- [x] Refusals of known clients (`BLOCKED`, `PHONE_LIMIT`) recorded in `booking_rejections` for the client card (ticket 12)
- [x] Tests for each rule
