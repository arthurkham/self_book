# 10: Admin calendar

**Milestone:** M1 — local demo

**What to build:** The admin sees bookings and time blocks in day, week and month views on desktop and on the phone, opens a booking card, changes the status and sees a badge for new bookings.

**Blocked by:** 07 (Guest books a slot)

**Status:** done (verified on the Mac 2026-11-27)

- [x] `AdminCalendar` adapter around FullCalendar Standard (MIT), customized only via options, render hooks and CSS variables (spec §9.1)
- [x] Desktop and mobile (< 768px) views as described in spec §9.1; Day / Week / Month switcher on all devices
- [x] Bookings and time blocks shown in the salon timezone; warning banner when the browser timezone differs (spec §3)
- [x] Booking card with details and status changes per spec §5.2 (COMPLETED / NO_SHOW revertible to CONFIRMED; CANCELLED terminal with `cancelled_at` / `cancelled_by` / `cancel_reason`)
- [x] Badge for unacknowledged bookings via `acknowledged_at` with polling (30 s); opening a booking card acknowledges it (spec §5.5)
- [x] Daily-ops screens checked at 360px width; minimal PWA manifest and icon (spec §9.2)
- [x] Calendar is the admin home; cancelled bookings hidden behind a "Show cancelled" toggle; COMPLETED / NO_SHOW only after the visit started
