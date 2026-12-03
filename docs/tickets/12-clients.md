# 12: Clients

**Milestone:** M1 — local demo

**What to build:** The admin browses and searches clients, opens a client card with booking history and blocks or unblocks a client. A blocked client cannot book on the landing page.

**Blocked by:** 07 (Guest books a slot)

**Status:** done (verified on the Mac 2026-11-27)

- [x] Client list with search by name and phone; the search endpoint is reusable by manual booking (ticket 14)
- [x] Client card with the client's booking history as a list
- [x] Block / unblock action; end to end, a blocked guest sees the neutral message (spec §6, §8)
- [x] Blocking requires a reason; store `blocked_at`, `blocked_reason`, `blocked_by_user_id` and show them on the client card (cleared on unblock)
- [x] Client card shows the client's rejected online booking attempts from `booking_rejections` (date, reason, service, requested time) — written by ticket 08
- [x] Responsive layout
- [ ] Audit logging of block / unblock is added with `audit_logs` in ticket 18
