# 14a: Edit client

**Milestone:** M1 — local demo

**What to build:** The admin edits a client's name, phone and email from the client card and from the manual booking form.

**Blocked by:** 14 (Manual booking)

**Status:** done (verified on the Mac 2026-12-01)

- [x] `PUT /api/admin/clients/:id` (all three fields at once): name (required), phone (optional, normalized to E.164, may be cleared), email (optional, may be cleared); returns the client card
- [x] A phone already used by another client → `409 PHONE_TAKEN` with that client's name; same UX as in ticket 14 (lookup while typing + server check). Client merge: R2
- [x] Renaming updates the name snapshot of the client's future `PENDING` / `CONFIRMED` bookings; past bookings keep their snapshot
- [x] Booking card: when the snapshot differs from the client's current name, show "Current name (booked as: old name)"; the current name links to the client card
- [x] One edit dialog, opened from the client card and with "✎ Edit" in the manual booking form (the form picks up the new data, e.g. a new email enables the confirmation checkbox)
- [x] No optimistic locking (only the admin edits clients in R1)
- [x] API tests: edit, `PHONE_TAKEN`, clearing the phone, snapshot update of future bookings only
