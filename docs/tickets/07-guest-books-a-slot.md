# 07: Guest books a slot

**Milestone:** M1 — local demo

**What to build:** A guest fills in the booking form and lands on a confirmation page with calendar links. If two guests try to take the same slot at the same time, exactly one succeeds and the other is asked to pick another time without losing the entered data.

**Blocked by:** 06 (Slot availability)

**Status:** done (verified on the Mac 2026-11-27)

- [x] `bookings`, `booking_items` and `clients` tables per spec §5.1 and §6, including `created_by_user_id` (null for guests); `EXCLUDE USING gist` constraint in a hand-written SQL migration
- [x] Form fields: name, phone (E.164 via libphonenumber, default region PL), optional email, comment with a no-medical-data hint, privacy consent checkbox (`privacy_accepted_at` + policy version = first 12 hex chars of the SHA-256 of the policy text shown) (spec §7, §12)
- [x] Client upserted by phone; name and email updated to the latest values (a repeat guest who leaves the email empty keeps the stored one)
- [x] Booking created as `CONFIRMED` with `blocked_until` = `ends_at` + buffer and one `booking_items` row with name/duration/price snapshot
- [x] Server re-validates the slot with the engine, which now accounts for existing bookings
- [x] Constraint violation returns `409 SLOT_TAKEN`; the UI refreshes slots and keeps the form data (spec §5.4)
- [x] `/booking/<public_id>` (128-bit random id) shows service, date/time in salon TZ, duration, price, address with map link and salon phone; no guest name or phone; `.ics` download and Google Calendar link; "call to cancel or reschedule" text (spec §7)
- [x] Concurrency test: two parallel bookings for the same slot → exactly one succeeds
- [x] Temporary generic rate limit on `POST /api/booking` (20/h per IP); the real anti-spam rules come in ticket 08
