# 13: Time blocks in the calendar

**Milestone:** M1 — local demo

**What to build:** The admin creates, edits and deletes time blocks with a comment directly in the calendar, on desktop and on the phone. Blocked time disappears from the landing slot picker.

**Blocked by:** 10 (Admin calendar)

**Status:** done (verified on the Mac 2026-11-27)

- [x] Create by selecting a time range on desktop, by tapping an empty slot on the phone, or with the "+" button (form with local dates/times, up to 31 days); overlapping bookings only produce a warning
- [x] Edit and delete with comment (click the block; 409 STALE_VERSION reloads the calendar)
- [x] Landing slots reflect blocks (uses the ticket 5 API and ticket 6 engine)
- [x] Tests for create / edit / delete: API tests (ticket 05) + E2E `@schedule` scenario; unit tests for the timezone conversion
