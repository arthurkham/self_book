# 15: Move

**Milestone:** M1 — local demo

**What to build:** The admin moves bookings to another time: by dragging on desktop or with the "Move" button in the booking card on any device. Time blocks are dragged and resized on desktop. The client can be told about the new time. Conflicting or stale changes are rejected safely.

**Blocked by:** 13 (Time blocks in the calendar), 14 (Manual booking)

**Status:** done (verified on the Mac 2026-12-01)

Decided 2026-12-01 (grilling): resizing bookings is dropped from R1 — a booking always lasts as long as its service (use a time block for extra time). This supersedes the resize part of spec §9.1 / Q23.

## Bookings

- [x] Only `PENDING` / `CONFIRMED` bookings that have not started yet can be moved: started → `400 BOOKING_STARTED`, other statuses → `400 BOOKING_NOT_MOVABLE`; moving to a time in the past → `400 MOVE_TO_PAST`
- [x] `POST /api/admin/bookings/:id/move/preview { startsAt }` → new times, soft-check warnings (`OUTSIDE_HOURS`, `DAY_OFF`, `TIME_BLOCK`, shared with ticket 14) and whether another booking takes the time; changes nothing
- [x] `POST /api/admin/bookings/:id/move { startsAt, version, acceptWarnings, notifyClient }`: shifts `starts_at`, `ends_at` and `blocked_until` by the same amount, `version + 1`, marks the booking as seen; warnings without `acceptWarnings` → `409 NEEDS_CONFIRMATION`; overlap → `409 SLOT_TAKEN`; stale `version` → `409 STALE_VERSION`
- [x] Start on a 5-minute grid

## Client email

- [x] `booking.rescheduled` event (enqueued in the move transaction) → "Appointment rescheduled" email to the client (landing language, Reply-To = salon email): old and new time, booking details, link to the confirmation page, new `.ics`
- [x] Sent only when "Send the client the new time" is checked: checked by default when the client has an email, disabled without one. No email to the master
- [x] `.ics` (email and confirmation page) carries `SEQUENCE` = booking `version` with the same `UID`, so calendar apps update the event instead of adding a second one

## Calendar UI

- [x] Desktop day / week views: drag a future movable booking; the move dialog opens with the new time pre-filled; "Cancel" / Esc reverts. No dragging in the month view, on the phone, or of started / other-status bookings
- [x] Move dialog (one component for dragging and for the "Move" button): current time, new date + time (5-min step), computed end, live preview of warnings / "taken" (debounced), the client email checkbox, "Move" (disabled while the time is taken)
- [x] "Move" button in the booking card on every device, hidden when the booking cannot be moved
- [x] Failure after confirming a drag (`SLOT_TAKEN`, `STALE_VERSION`): the booking returns to its place, the calendar reloads, a toast explains; in the form the error is shown in the form
- [x] Simple toast component (`role="status"`, no library)

## Time blocks

- [x] Desktop: drag and resize, saved at once with the existing `PUT /api/admin/time-blocks/:id` + `version`; overlapping bookings → warning toast; `STALE_VERSION` → revert + reload + toast

## Tests

- [x] API integration tests: move, preview changes nothing, each warning, `SLOT_TAKEN`, `STALE_VERSION`, `BOOKING_STARTED`, `MOVE_TO_PAST`, `BOOKING_NOT_MOVABLE`, reschedule email sent / not sent, `SEQUENCE` in `.ics`; no new E2E scenario

**Known limitation (2026-12-02):** the "Google Calendar" button on the confirmation page is a Google template link, which always creates a new event; only the `.ics` (same `UID`, higher `SEQUENCE`) updates an existing one. A Google entry added before a move therefore stays at the old time. After a move, the confirmation page and the "rescheduled" email ask the client to delete the old entry. Real updates in Google Calendar would need the emails to carry a calendar invitation (`METHOD:REQUEST`): a possible R2 improvement.
