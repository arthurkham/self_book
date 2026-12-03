# 04: Services

**Milestone:** M1 — local demo

**What to build:** The admin manages services (with optional categories) in the admin panel. The landing page lists active services grouped by category, with localized names and correctly formatted prices.

**Blocked by:** 03 (Salon profile & landing theme)

**Status:** done (verified on the Mac 2026-11-26)

- [x] `services` and `service_categories` tables with the fields from spec §4
- [x] Admin CRUD for services and categories; drag to reorder (↑ / ↓ on touch); archive and unarchive instead of delete; deleting a non-empty category asks before moving its services to "No category"
- [x] Name and description stored as JSONB per locale (Polish name required)
- [x] Prices stored as integer `price_minor` in the salon currency and shown according to `price_type` (`FIXED`, `FROM`, `ON_REQUEST`)
- [x] Landing lists active, non-archived services by category in `sort_order` (featured services moved to R2)
- [x] Tests cover validation, archiving and ordering
