# 05: Working hours, days off & time-block model

**Milestone:** M1 — local demo

**What to build:** The admin sets the working hours: one "from–to" pair per weekday, an unchecked day is a day off. A list of days off (specific dates) closes the salon on holidays or during a vacation. Time blocks exist in the data model and API so the slot engine can respect them from the start; their calendar UI comes in ticket 13. The landing page shows opening hours derived from the working hours.

**Blocked by:** 03 (Salon profile & landing theme)

**Status:** done (verified on the Mac 2026-11-26)

- [x] Tables `schedule_intervals` (weekday + local start/end), `days_off` (date) and `time_blocks` (`timestamptz` range + comment + `version`), all referencing `master_profile_id` (spec §3)
- [x] A fresh installation starts with Mon–Fri 09:00–18:00 (seeded with the master profile; the migration seeds existing profiles)
- [x] Responsive admin screen: working hours (checkbox + from–to per weekday, one Save) and the days-off list (add a date, remove)
- [x] Time blocks: API create / update (optimistic `version`) / delete / list by range (no UI yet)
- [x] Validation: end after start, 5-minute steps, within one day; one interval per weekday in R1
- [x] `workingIntervalsOn(date)` returns the local working intervals of a date (a day off closes the day) for the slot engine (ticket 06)
- [x] Landing opening hours (contact section + JSON-LD `openingHoursSpecification`) are derived from the working hours
- [x] Tests cover a day off overriding the working hours, validation, and time-block CRUD with stale versions
