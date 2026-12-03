# 14: Manual booking

**Milestone:** M1 — local demo

**What to build:** The admin creates a booking from the calendar by tapping an empty slot, selecting a range on desktop or using the "+" button, picking an existing client or entering a new one.

**Blocked by:** 10 (Admin calendar), 12 (Clients)

**Status:** done (verified on the Mac 2026-12-01)

## API: `POST /api/admin/bookings` (`booking:create:all`)

- [x] One service, start time, client (`{ id }` of an existing client or a new `{ name, phone?, email? }`), comment, "no buffer" flag, "send confirmation to the client" flag, status for past bookings
- [x] Soft checks (spec §5.3), shared with ticket 15 (move & resize): `OUTSIDE_HOURS` (service, without buffer, outside the working interval), `DAY_OFF`, `TIME_BLOCK` (overlaps a time block), `IN_PAST`. Any of them without `acceptWarnings: true` → `409 NEEDS_CONFIRMATION` with the full list; the UI shows them and resends after the admin confirms
- [x] Silently allowed for the admin: lead time, horizon, buffer past closing, starts off the 15-min slot grid
- [x] Overlap with another booking → `409 SLOT_TAKEN` (DB constraint, never bypassed); the form keeps its data
- [x] Status `CONFIRMED`; a booking in the past may be created as `COMPLETED` (form default), `NO_SHOW` or `CONFIRMED`
- [x] `created_by_user_id` stored; `acknowledged_at = now` (not shown in the "new bookings" badge); client name snapshot = the client's current name; no privacy consent fields
- [x] "No buffer" checkbox: `blocked_until = ends_at`; otherwise the service buffer applies. Duration always comes from the service
- [x] New client: name required, phone optional (E.164), email optional; a phone already used by another client → `409 PHONE_TAKEN` with that client's id and name
- [x] Blocked clients can be booked manually (the form shows the "blocked" badge and reason); the per-phone active bookings limit does not apply
- [x] Exact client lookup by phone: `GET /api/admin/clients?phone=<E.164>` (unique index, no `ILIKE`)

## Notifications

- [x] `BookingCreatedEvent` gets optional `notifyMaster` / `notifyGuest` flags (missing = `true`, so guest bookings and jobs already queued keep working)
- [x] Admin-created bookings: no email to the master; email to the client only when "Send confirmation to the client" is checked when saving

## Calendar UI (mobile-first, 360px)

- [x] Tapping an empty slot, selecting a range on desktop, or the "+" button asks "Booking / Time block" (the time-block form exists since ticket 13)
- [x] Booking form: service; date + start time (5-min step); computed end shown ("until 11:15"); "No buffer" checkbox with "+N min buffer" hint; client autocomplete (from 2 characters, name / phone / "blocked" badge, via the ticket 12 search) with "+ New client" at the end of the list; comment
- [x] Start = start of the tapped slot or selection; the end of a selection is ignored. "+" starts at the next 15-minute mark when today is shown, otherwise at the start of the working day of the shown date
- [x] New client: while typing, a complete valid phone (debounce 400 ms) is looked up; if taken: "This number belongs to X — select?"; the server still answers `PHONE_TAKEN` (race) with the same "Select" button
- [x] "✎ Edit" next to the selected client opens the client edit dialog (done in ticket 14a)
- [x] "Send confirmation to the client" checkbox: checked by default for a future booking when the client has an email; unchecked (but can be checked) for a booking in the past; disabled with a hint when the client has no email; switching the date to the past unchecks it, switching back does not re-check it
- [x] Past booking: status selector (`COMPLETED` default / `NO_SHOW` / `CONFIRMED`)
- [x] Warnings dialog lists every warning; `IN_PAST` additionally requires the checkbox "I understand this booking is in the past" before "Create anyway" is enabled
- [x] In the month view a day tap still opens that day; bookings are created from day / week views and with "+"
- [x] PL + EN texts

## Tests

- [x] API integration tests: existing and new client, `PHONE_TAKEN`, each warning, `NEEDS_CONFIRMATION` → success with `acceptWarnings`, `SLOT_TAKEN`, no buffer, past status, `created_by_user_id`, notification flags; no new E2E scenario

## Deferred

- R2: a separate permission `booking:create:past` for booking in the past (staff without admin rights)
