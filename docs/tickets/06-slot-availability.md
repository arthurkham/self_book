# 06: Slot availability

**Milestone:** M1 — local demo

**What to build:** A guest on the landing page picks a service and a date and sees the available start times in the salon timezone. Nothing is booked yet.

**Blocked by:** 04 (Services), 05 (Working hours, days off & time-block model)

**Status:** done (verified on the Mac 2026-11-26)

- [x] Slot engine is a pure function of: working hours, days off, time blocks, existing blocking bookings (none until ticket 7), service duration + buffer and salon slot rules (spec §5.3)
- [x] Rules: slot step from the salon settings (default 15 min, grid from the start of the working interval), minimum lead time, booking horizon; service + buffer must end within a working interval unless `allow_buffer_past_closing`; time blocks remove slots
- [x] Unit tests: DST transitions in the salon timezone, days off, time blocks, lead-time and horizon edges, buffer past closing on and off
- [x] Public endpoints, rate-limited per IP (60/min): `GET /api/booking/availability?serviceId&month` (dates with free slots) and `GET /api/booking/slots?serviceId&date`; inactive or archived services return 404
- [x] Mobile-first slot picker on a separate page `/book` (service → month calendar → time) showing times in the salon timezone, with a notice when the visitor's timezone differs; "Book" buttons in the hero and next to each service (`/book?service=<id>`)
