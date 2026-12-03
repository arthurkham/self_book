# 02: Admin login

**Milestone:** M1 — local demo

**What to build:** On first start the SUPER_ADMIN is created from `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` together with the single master profile. The admin opens `/admin`, logs in with email and password, lands in the admin shell (PL/EN) and can log out. Unauthenticated requests to `/admin` redirect to the login page.

**Blocked by:** 01 (Walking skeleton)

**Status:** done

- [x] `users`, `sessions` and `master_profiles` tables; bootstrap is idempotent and runs only if no SUPER_ADMIN exists (spec §2.2)
- [x] Passwords hashed with Argon2id
- [x] Login issues a 256-bit opaque `sid` cookie (`HttpOnly; Secure; SameSite=Strict; Path=/`); only its hash is stored; 7 days idle / 30 days absolute; `last_used_at` updated at most once per minute; logout deletes the session row (spec §2.3)
- [x] `Origin` header check on all state-changing requests; Helmet enabled
- [x] `@RequirePermission(...)` decorator and guard; in R1 the guard allows only SUPER_ADMIN (spec §2.1)
- [x] Request validation via NestJS 12 built-in Standard Schema support: global `StandardSchemaValidationPipe`, login body validated with a Zod schema from `packages/contracts`; validation errors mapped to `ApiError` (`VALIDATION_ERROR` + field paths) (spec §18)
- [x] Login endpoint is rate-limited (`@nestjs/throttler`, in-memory storage)
- [x] Admin shell layout with next-intl, PL + EN messages and a Cyrillic-capable font (spec §10)
- [x] Integration tests: successful and failed login, expired session, deleted session, guard rejects non-super-admin, `Origin` mismatch rejected
- Out of scope: forced password change and TOTP (ticket 17)
