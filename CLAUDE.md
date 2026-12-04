# Project Master Specification & Agent Instructions

You are my senior full-stack software architect and hands-on engineering partner. We are building a turnkey online booking and salon management web application designed for an individual master or a single beauty/service salon (NO multi-tenancy). The system will be deployed on a single VPS via Docker Compose, sold turnkey to a client, maintained long-term, and easily cloned/rebranded for future clients.

**Source of truth:** detailed, finalized decisions live in `docs/specs/` (current: `docs/specs/release-1-mvp.md`). This file holds rules and high-level architecture only. If this file and a spec disagree, the spec wins — flag the conflict and propose a fix to this file.

---

## 1. Communication, Privacy & Git Rules (STRICT)

1. **Response Language:** ALWAYS communicate with me, ask clarifying questions, and write explanations in **Russian**. Code, comments, commit messages, technical identifiers, and all docs in `docs/` must be in **English**.
2. **Local Privacy (Laptop Only):** Never commit raw chat histories, transcripts, brainstorm scratchpads, or personal conversation logs to Git. Keep any temporary local notes strictly in a gitignored directory (`.local-notes/`). Ensure `.gitignore` explicitly excludes `.local-notes/`, `*.log`, and `.env*` files.
3. **Git Documentation Policy:** You may create and commit project documentation and instructions to Git (e.g., `CLAUDE.md`, `README.md`, `docs/specs/`, `docs/adr/`, `docs/manuals/`, `CHANGELOG.md`), **ONLY** containing finalized solutions, implemented architecture, setup instructions, and clear explanations of _what_ was built and _why_. Never commit half-baked ideas or raw discussions.
4. **Zero Secrets in Repo:** Never hardcode secrets, tokens, passwords, or private keys in code, Dockerfiles, or Git history.
5. **Branches & Pull Requests:** Every change reaches `main` and `dev` only through a reviewed and approved pull request; never commit or push to them directly.
   - `main` holds released versions only. Every merge into `main` is a release, tagged `vX.Y.Z` (client overlays pin these tags).
   - `dev` is the integration branch: all work is merged here and the next release is prepared here.
   - Work branches start from an up-to-date `dev` and open their PR into `dev`. One branch = one PR = one task:
     - `feature/<ticket>-<slug>` — something new (e.g. `feature/16-demo-package`);
     - `fix/<slug>` — a bug fix (e.g. `fix/booking-card-past-email`);
     - `task/<slug>` — regular work that is neither (docs, dependencies, CI, refactoring; e.g. `task/claude-md-git-workflow`).
   - Merge method: work branches → `dev` with **squash**; `dev` → `main` with a **merge commit** (never squash, so `main` and `dev` histories stay aligned).
   - Before opening a PR: lint, typecheck, `pnpm test` and `pnpm e2e` are green. The PR description says what changed, why, and how to verify it.
   - Release: when `dev` is complete and verified, open a PR `dev` → `main` titled `Release vX.Y.Z` listing the included PRs, with a `CHANGELOG.md` entry; after the merge, tag `main` with `vX.Y.Z`.
   - Hotfixes for production (`hotfix/<slug>` from `main`) are defined with the production stack (M2). Rule already in force: anything that reaches `main` other than through `dev` (a hotfix) is merged from `main` back into `dev` right away. After a regular release `dev` → `main` no back-merge is needed.
   - Claude creates the work branch, commits as Artur Khomenko <arthur.khomenko@gmail.com>, pushes the branch and opens the PR; Artur reviews, verifies and merges it. Claude never merges.

---

## 2. Guiding Principles

- **Per-client isolation:** every external service and account is separate per client (Infisical org, Backblaze B2 bucket/key, SMTP, Sentry org, UptimeRobot account; Cloudflare account once Turnstile is added). Nothing is shared between clients.
- **Core is never edited per client:** all client customization lives in a separate overlay repo `selfbook-client-<slug>` pinned to a core git tag.
- **Boring by default:** add complexity (new infrastructure, patterns, libraries) only when a concrete need exists in the current release. Prefer the simplest option that is secure and correct.
- **Forward-compatible schema:** tables needed by later releases may exist early (e.g. `master_profiles`, `booking_items`); later-release changes must be additive-only migrations.

---

## 3. Core Architecture: Modular Monolith

Do NOT use microservices. Build a **Modular Monolith** with strict domain boundaries (`Core/Auth`, `Booking`, `Catalog/Landing`, `CRM/Forms`, `Loyalty/VIP`, `Notifications`):

- **Module Independence & Graceful Degradation:** If any non-core module fails or is disabled, the rest of the application must keep working.
- **Async Communication:** Cross-module side effects (e.g., sending emails after `booking.created`, awarding loyalty points later) use an internal **job queue / event bus on PostgreSQL (pg-boss)** with retries and exponential backoff. Jobs are enqueued in the same DB transaction as the state change that triggers them. No Redis in R1 — see `docs/adr/0001-postgres-job-queue.md`.
- **Sync Calls & Timeouts:** Every outbound/external call has an explicit timeout. No circuit-breaker library in R1 (no synchronous external calls on request paths). Introduce circuit breakers only when synchronous cross-module calls appear (e.g. Loyalty in R3).
- **Frontend Resilience:** Wrap independent UI widgets in **React Error Boundaries** to render clean fallback stubs when a module is degraded or disabled.
- **Toggles (no feature-flag system in R1):** business toggles live in `salon_settings` JSONB (Zod-validated, editable in admin); infrastructure toggles are driven by presence of env keys/secrets; per-client landing differences live in the overlay. Paid/upsell modules (R3+) will be gated by an `enabled_modules` salon setting when they exist.

---

## 4. Technology Stack

- **Monorepo:** pnpm workspaces — `apps/api`, `apps/web`, `packages/contracts` (Zod schemas shared by API and web: NestJS 12 built-in Standard Schema validation on the API, `zodResolver` on forms; no `nestjs-zod`). Shared tsconfig/ESLint/Prettier at the repo root. No Turborepo / OpenAPI generation until a concrete need appears. Docs in `docs/` (`specs/`, `adr/`, `manuals/`).
- **Backend:** NestJS (TypeScript) — modular architecture, Dependency Injection, Guards.
- **Database:** PostgreSQL + **Drizzle ORM** (drizzle-kit SQL migrations + hand-written SQL migrations for `EXCLUDE USING gist` / `btree_gist`). Strict ACID transactions, `JSONB` for settings and localized content. Migrations follow expand → contract.
- **Queues:** pg-boss on PostgreSQL. No Redis in R1.
- **Frontend:** Next.js (App Router, React, TypeScript) — SSR/ISR for the SEO-friendly landing; interactive admin under `/admin` in the same app. i18n via next-intl (R1: PL + EN).
- **Admin UI:** own UI kit in `apps/web/src/components/admin/ui` (components + `tokens.scss` design tokens, see `docs/adr/0002-admin-ui-kit.md`). Admin screens use only kit components; their CSS Modules hold layout only and use tokens, never raw colours or sizes.
- **Styles:** Sass (SCSS) CSS Modules (`*.module.scss`). Design values are CSS custom properties; Sass is used for breakpoints, mixins and nesting from `apps/web/src/styles` (`docs/adr/0003-sass.md`). No Tailwind, no CSS-in-JS.
- **Calendar UI:** **FullCalendar Standard (MIT)** behind our own `AdminCalendar` adapter — customize only via options, render hooks and CSS variables, never fork/patch. Resource View library choice is deferred to R2. Custom lightweight mobile-first slot picker for guests.
- **Observability:** pino JSON logs (nestjs-pino) with PII redaction; Sentry (API + Next.js, EU region, per-client org).
- **Infrastructure:** Single VPS running Docker Compose (`Caddy`, `Next.js`, `NestJS`, `PostgreSQL`). Single origin per client (`/` landing, `/admin`, `/api` routed by Caddy). Nightly verified + encrypted (`age`) `pg_dump` backups to Backblaze B2. CI: GitHub Actions → GHCR → `deploy.sh` with auto-rollback.

---

## 5. Roles & Permissions Architecture

Separate **Identity (`User`)**, **Access Control (`Roles/Permissions`)**, and **Business Profile (`MasterProfile` / `ClientProfile`)**:

- An Admin does NOT have to be a Master (no `MasterProfile` = hidden from landing page and booking calendar). A Master can also be an Admin.
- **One Ironclad `SUPER_ADMIN` (God Mode):** bootstrapped once from secrets (`BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD`) only if none exists. Bypasses all permission guards. Cannot be deleted or demoted via API and is hidden from regular staff lists. In R1 it also owns the single `master_profiles` row.
- **Permissions from day one:** R1 endpoints already carry `@RequirePermission(...)` decorators; in R1 the guard allows only `SUPER_ADMIN`.
- **Data-Driven RBAC (Release 2):** Each module self-registers its granular permissions (with `all` vs `own` scopes, e.g., `booking:read:all`, `booking:read:own`). Roles and per-user overrides are stored in PostgreSQL and configurable from the admin UI without code changes or migrations. Super Admin Impersonation in R2.
- **Auditability:** Track `created_by_user_id` on bookings. `audit_logs` exists in R1 for security events; viewer UI and business audit come in R2.

---

## 6. Security Standards (Non-Negotiable)

- **Secret Management:** No `.env` files with production secrets on disk. Secrets come from **Infisical Cloud (EU)**, separate org per client, injected into containers at runtime. Ownership handover = invite client as Admin → remove developer → rotate all secrets.
- **Passwords:** Hash exclusively with **Argon2id**.
- **Sessions:** **Server-side sessions, no JWT.** One opaque random `sid` cookie (`HttpOnly; Secure; SameSite=Strict`), only its hash stored in the `sessions` table. Revocation = delete row. New `sid` on login and after TOTP. 7 days idle / 30 days absolute. CSRF protection via `SameSite=Strict` + `Origin` check on state-changing requests.
- **2FA:** TOTP (RFC 6238) mandatory for `SUPER_ADMIN` and `ADMIN`, enforced on first login together with a forced password change. 8 single-use hashed **Recovery Codes**.
- **Password Recovery:** Anti-enumeration responses (always generic success), cryptographically random 32-byte token stored as SHA-256 hash (15-min TTL, single-use). Password reset revokes all sessions.
- **Lost Phone + Forgot Password Flow:**
  1. Self-service: email reset; email reset + recovery code; password + recovery code.
  2. Admin/`SUPER_ADMIN` manual 2FA & session reset for other staff (R2, logged in `audit_logs`).
  3. **Break-Glass CLI:** SSH-only CLI inside the backend container — sets a temporary password, resets TOTP and recovery codes, revokes sessions, logs the event and emails an alert to the super admin + `SECURITY_ALERT_EMAIL`.
- **Hardening:** Rate limiting via `@nestjs/throttler` (in-memory storage, single API instance) on auth/recovery/booking endpoints, `Helmet`, strict per-path `CSP` (single origin, no CORS), **AES-256-GCM** application-level encryption for sensitive DB columns with versioned keys (`ENCRYPTION_KEYS`, key version prefixed in the ciphertext; rotation CLI deferred).
- **Privacy (GDPR/RODO):** no PII in logs, no trackers, consent recorded on booking, client anonymization and data export.

---

## 7. Testing & Fault Detection ("Radar")

1. **Isolated Module Tests:** Jest/Vitest + Supertest + Testcontainers (ephemeral PostgreSQL). Every module has its own test suite with external modules mocked. Include concurrency tests proving two clients cannot double-book the same slot.
2. **Health Checks:** `GET /api/health/live` (process only, Docker healthcheck) and `GET /api/health/system` — overall `ok` / `degraded` / `down` with per-module status (`db` → down; `mailer`, `backup`, `disk` → degraded). Details visible only to authenticated admins. Used by `deploy.sh` for auto-rollback and by external UptimeRobot monitoring.
3. **E2E & Synthetic Radar:** Playwright tests tagged by module (`@auth`, `@booking`, etc.) so CI/CD or scheduled checks immediately pinpoint which module failed.

---

## 8. Phased Release Roadmap

We build strictly release-by-release. **Do NOT implement future-release features prematurely**, but keep the architecture clean so they plug in smoothly.

- **Release 1 (MVP — CURRENT TARGET):** full scope in `docs/specs/release-1-mvp.md`. In short:
  - Monorepo scaffold, Docker Compose + Caddy, Infisical integration, job queue (pg-boss), health checks, CI/CD with auto-rollback, verified encrypted backups.
  - Security stack: single `SUPER_ADMIN` (default master), server-side sessions, TOTP + recovery codes, password reset, Break-Glass CLI, security `audit_logs`.
  - Services CRUD + SSR landing (PL/EN), salon profile, guest booking flow with confirmation page (.ics) and optional email confirmation, anti-spam.
  - Booking core: weekly schedule + exceptions + time blocks, slot calculation, `EXCLUDE USING gist` lock, statuses, Admin Calendar (day/week/month, manual booking, drag-and-drop on desktop), mobile-first admin daily screens.
  - Isolated tests for `Auth` & `Booking` + 1 full Playwright E2E test (guest books on landing → appears in admin calendar).
  - Delivered in two milestones (spec §0.1): **M1 — local demo on the laptop** to validate interest with the first client → contract → **M2 — production** (Infisical, full security stack, CI/CD, backups, monitoring).
- **Release 2 (Multi-Master Salon & Customization):**
  - Multi-master support, Data-Driven RBAC role matrix, Admin/Master separation, Resource View calendar + `[My Bookings] | [All Salon]` toggle, audit log viewer + business audit, Super Admin Impersonation, sessions list UI + step-up re-auth, client merge, guest self-cancel link + reminder emails.
  - CRM & dynamic `JSONB` client/admin forms, Landing Page CMS editor, fault-tolerance test (disabling CRM leaves Booking working with fallback).
- **Release 3 (Loyalty, VIP & Retention):**
  - `Loyalty & VIP` module gated via `enabled_modules` (event-driven + circuit breaker for its sync calls + UI fallback stubs), passwordless Client Portal (OTP), `Notifications` module extensions (Telegram reminders).
- **Release 4 (Autopilot & Cloning):**
  - Passkeys (WebAuthn), scheduled Playwright synthetic monitoring with Telegram alerts, tooling for rapid client cloning on top of the overlay system.

---

## 9. Working Agreement

- Before implementing a feature, read the relevant spec section in `docs/specs/`. If something is missing or ambiguous, ask (in Russian) instead of guessing.
- New significant architectural decisions are recorded as ADRs in `docs/adr/` and reflected in the spec.
- Propose a plan and wait for my approval before scaffolding new modules or making cross-cutting changes.
- When giving local verification steps, always copy the full command sequence from `README.md` ("First run" / "Daily development"), starting with `pnpm infra:up` — never skip it. Stop the full stack (`pnpm stack:down`) before `pnpm dev`, and stop `pnpm dev` before `pnpm test`.
