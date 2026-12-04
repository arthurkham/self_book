# selfbook

Turnkey online booking and salon management app for a single master or salon.
NestJS API + Next.js web app + PostgreSQL, deployed with Docker Compose on a single VPS.

- Specification: [`docs/specs/release-1-mvp.md`](docs/specs/release-1-mvp.md)
- Architecture decisions: [`docs/adr/`](docs/adr/)
- Tickets: [`docs/tickets/`](docs/tickets/)

## Repository layout

```
apps/api            NestJS API (served under /api)
apps/web            Next.js app: landing (/) and admin (/admin)
packages/contracts  Zod schemas shared by API and web
e2e                 Playwright end-to-end tests
docs                Specification, ADRs, tickets
infra/caddy         Caddyfile (single-origin routing)
infra/docker        Dockerfiles
compose.yaml        Local infrastructure: PostgreSQL, Mailpit, Caddy
compose.stack.yaml  Full stack in containers (layered on compose.yaml)
compose.demo.yaml   Laptop demo (layered on both, project selfbook-demo)
scripts             demo.sh (laptop demo), e2e.sh (E2E stack)
```

## Run the demo

The whole app in Docker with a realistic demo salon, for showing the product on a laptop.
Only **Docker Desktop** (running) is needed: no Node, no pnpm.

```bash
./scripts/demo.sh            # build (first run: a few minutes), start, fill an empty database
./scripts/demo.sh reset      # fresh demo data: dates relative to today (do it before each showing)
./scripts/demo.sh down       # stop; the demo data is kept
./scripts/demo.sh down -v    # stop and delete the demo data
./scripts/demo.sh totp       # current two-factor code of the demo admin
./scripts/demo.sh totp --qr  # QR code to add the demo admin to an authenticator app (once)
```

Developers can use the shortcuts `pnpm demo`, `pnpm demo:reset` and `pnpm demo:down`.

| URL                           | What                                                                                       |
| ----------------------------- | ------------------------------------------------------------------------------------------ |
| <http://localhost:8080>       | Salon landing page and guest booking                                                       |
| <http://localhost:8080/admin> | Admin panel: `demo@studio-anna.example` / `demo-password-2026`, then the code from the app |
| <http://localhost:8025>       | Mailpit: every email the demo sends (nothing leaves the laptop)                            |

- The demo runs as its own Compose project `selfbook-demo` with its own database volume:
  `reset` and `down -v` never touch the development database.
- Configuration comes from `.env.demo` (gitignored), created on the first run from
  [`.env.demo.example`](.env.demo.example). Demo-only values, never production secrets.
- Starting again keeps the data, including bookings made during a showing; `reset` restores the
  original demo data (the admin account is kept).
- It uses the same ports as the dev stack (8080, 8025, 1025, 5432), so only one of them can run.
  If a port is taken, the script names it and the command that stops its owner.
- **Mobile layout:** open the admin or the landing in Chrome, press `F12` (`⌥⌘I` on a Mac),
  turn on the device toolbar (`⇧⌘M` / `Ctrl+Shift+M`) and pick a phone, e.g. iPhone SE, then
  reload. Daily admin screens are designed for 360 px.
- **Two-factor login:** the demo admin is created with TOTP already enabled (`APP_PROFILE=demo`,
  `BOOTSTRAP_ADMIN_TOTP_SECRET` in `.env.demo`). Before the first showing, run
  `./scripts/demo.sh totp --qr` and scan the QR with an authenticator app (Google Authenticator,
  1Password, …); the QR contains the secret, so do it privately. At the showing, log in with the
  password and the current code from the phone. Without a phone: `./scripts/demo.sh totp`.
- **After updating from a version without two-factor login:** delete `.env.demo` (it is created
  again from the example with the new variables), then either log in as before and go through the
  first-login wizard (data kept), or recreate the demo with `./scripts/demo.sh down -v` and
  `./scripts/demo.sh` — `down -v` **deletes all demo data**, the new admin is created with TOTP
  already enabled. An admin who went through the wizard has their own password and authenticator
  secret: `./scripts/demo.sh totp [--qr]` and `./scripts/demo.sh e2e` do not work for that account
  (`reset` keeps it); to use them, recreate the demo with `down -v`.
- Walkthrough for a showing: [`docs/manuals/demo-walkthrough.md`](docs/manuals/demo-walkthrough.md).

## Prerequisites

- **Node.js 26** (version pinned in `.nvmrc`): `nvm install && nvm use`
- **pnpm 12**: `npm install -g pnpm@12.23.0`
- **Docker Desktop** (or another Docker engine), running

## First run

```bash
cp .env.example .env     # local development values only
pnpm install
pnpm infra:up            # PostgreSQL, Mailpit, Caddy in Docker
pnpm db:migrate          # apply database migrations
pnpm dev                 # API + web on the host with hot reload
```

Open <http://localhost:8080> for the salon landing page and <http://localhost:8080/admin> for the
admin panel (see [Admin login](#admin-login)). `pnpm seed:demo` fills the app with demo data.

## Daily development

```bash
pnpm infra:up            # once per session (no-op if already running)
pnpm dev
```

| URL                                       | What                                         |
| ----------------------------------------- | -------------------------------------------- |
| <http://localhost:8080>                   | The app through Caddy — always use this one  |
| <http://localhost:8080/admin>             | Admin panel (login with the dev credentials) |
| <http://localhost:8080/api/health/system> | Overall system status                        |
| <http://localhost:8025>                   | Mailpit: every email sent locally            |
| <http://localhost:8080/admin/ui>          | Admin UI kit: every component (dev only)     |

The apps also listen directly on `:3000` (web) and `:3001` (API), but cookies and routing
behave as in production only through Caddy on `:8080`.

The Docker ports (PostgreSQL, Mailpit, Caddy) are published on `127.0.0.1` only, so the dev
database and the demo emails are never reachable from the Wi-Fi the laptop is on.

`pnpm infra:down` stops the containers; the database volume is kept.

### Admin login

On its first start the API creates the single SUPER_ADMIN from `BOOTSTRAP_ADMIN_EMAIL` /
`BOOTSTRAP_ADMIN_PASSWORD` (see `.env.example`: `admin@example.com` / `change-me-dev-password`).
Once the account exists these values are ignored; changing them does not change the password.

Login has two factors (spec §2.2–2.3, [ADR-0004](docs/adr/0004-login-stages-and-totp.md)): the
password, then a 6-digit code from an authenticator app. Locally the admin is created with TOTP
already enabled from `BOOTSTRAP_ADMIN_TOTP_SECRET` (allowed only with `APP_PROFILE=local`, `demo` or
`e2e`), so there is no first-login wizard:

```bash
pnpm totp                # current code for the local admin (reads .env)
```

Without `BOOTSTRAP_ADMIN_TOTP_SECRET` (as in production) the first login goes through the wizard:
new password → authenticator app → recovery codes. `ENCRYPTION_KEYS` must be set (see
`.env.example`), or the API does not start.

**After updating an existing database** to this version: add the new variables from
`.env.example` to your `.env`, run `pnpm db:migrate` (it logs everyone out), then log in: the admin
created earlier goes through the first-login wizard and keeps its data. Alternatively recreate the
database so the bootstrap creates an admin with TOTP already enabled — this **deletes all local
data**: `pnpm infra:down -v && pnpm infra:up && pnpm db:migrate`. `pnpm totp` does not work
for an admin who went through the wizard: their authenticator secret is not the one in `.env`.

### Demo data

```bash
pnpm seed:demo           # fills an empty database: salon, services, clients, ~5 weeks of bookings
pnpm seed:demo --reset   # replaces existing business data (the admin account is kept)
```

Dates are relative to today; past bookings appear in every status. The script refuses a database
that already holds services, clients or bookings unless `--reset` is given, and never runs with
`NODE_ENV=production`.

## Full stack in containers

Builds the API and web images from the local source and runs everything in Docker, the
way it will run on a server:

```bash
pnpm dev                 # stop it first if running (ports 3000/3001 are not needed here)
pnpm stack:up            # build images, run migrations, start api + web + caddy
docker compose -f compose.yaml -f compose.stack.yaml ps
pnpm stack:down
```

## Salon settings & client overlays

- The salon profile is edited in the admin at `/admin/settings/salon`; the landing shows changes
  within about 10 seconds.
- Timezone and currency are fixed per installation and not editable in the admin. To change them,
  update the database directly, e.g.:
  `UPDATE salon_settings SET data = data || '{"timezone":"Europe/Warsaw","currency":"PLN"}'::jsonb;`
- Landing look per client comes from an overlay: `apps/web/overlays/default` is the core one
  (`landing.config.ts`, `theme.css`, `assets/`). Locally pick another with
  `OVERLAY_PATH=overlays/<name> pnpm dev` (folder inside `apps/web`); for the Docker image pass
  `--build-arg OVERLAY_DIR=<folder in the build context>`.

## Admin UI kit

Admin screens are built only from the components in `apps/web/src/components/admin/ui`
(buttons, form fields, dialogs, menus, tabs, badges, layout) and the design tokens in its
`tokens.scss`; a screen's own CSS Module (`.module.scss`) holds layout only and uses tokens, not raw values.
See [ADR-0002](docs/adr/0002-admin-ui-kit.md) and the showcase at `/admin/ui` (dev only).

## Styles

Sass (SCSS) with CSS Modules: every component or screen has its own `*.module.scss`.
Design values stay CSS custom properties (admin `tokens.scss`, the overlay's `--brand-*` in
`theme.css`); Sass adds only what CSS lacks, from `apps/web/src/styles`: breakpoint mixins
(`@include up(md)`), shared mixins (`focus-ring`, `visually-hidden`, `reset-list`) and nesting.
Import them with `@use 'styles' as *;` (Sass load path `apps/web/src`, set in `next.config.ts`). See
[ADR-0003](docs/adr/0003-sass.md).

## Database migrations

- Schema lives in `apps/api/src/db/schema.ts`; generate a migration with `pnpm db:generate`.
- Constraints drizzle-kit cannot express (extensions, `EXCLUDE`) go into hand-written SQL
  migrations: `pnpm --filter @selfbook/api exec drizzle-kit generate --custom --name <name>`.
- Migrations follow expand → contract (spec §19).

## Checks

```bash
pnpm lint
pnpm typecheck
pnpm test:unit           # no Docker needed
pnpm test:int            # integration tests only (Docker must be running)
pnpm test                # all tests (Docker must be running)
pnpm audit --audit-level=high   # dependency advisories; CI fails on high or critical
```

GitHub Actions (`.github/workflows/ci.yml`) runs the same checks, the integration tests and the
E2E suite on every pull request and on every push to `dev` and `main`. A push to a work branch
(`feature/`, `fix/`, `task/`) is checked once its pull request is open. Actions are pinned to
commit SHAs; Dependabot opens a weekly PR into `dev` when they have updates.

Integration tests (`*.int.test.ts`) start a throwaway PostgreSQL with Testcontainers.
To use an already running PostgreSQL server instead (e.g. a CI service container), set
`TEST_DATABASE_URL` to a superuser connection URL: each test file then creates and drops its own
database there.

## E2E tests

Playwright tests of the main user paths, tagged by module (`@booking`, `@auth`). They run against
a throwaway Compose stack (project `selfbook-e2e`, <http://localhost:8090>) whose database lives
in memory and starts empty on every run; your dev database and the dev stack are not touched.

```bash
pnpm --filter @selfbook/e2e exec playwright install chromium   # once per machine
pnpm e2e                    # build, start, test, remove the stack (Docker must be running)
pnpm e2e --grep @booking    # one module only
```

On failure, traces and screenshots are in `e2e/test-results/` (the `setup` and `recovery` projects
write no traces and keep their raw results in `e2e/test-results-private/`, because their screens show
recovery codes and TOTP keys; CI uploads only `e2e/diagnostics/summary.json` for them, and its log shows statuses and sanitized failures only, see `e2e/reporters/ci-reporter.mjs`); open a trace with
`pnpm --filter @selfbook/e2e exec playwright show-trace <path to trace.zip>`.
To run the tests against another running stack, set `E2E_BASE_URL` (and `E2E_ADMIN_EMAIL` /
`E2E_ADMIN_PASSWORD`) and call `pnpm --filter @selfbook/e2e e2e`. (The package has no `test`
script on purpose, so `pnpm test` never needs the E2E stack.)

Against the running demo (seeded data): `./scripts/demo.sh e2e` (or `pnpm demo:e2e`). It logs in
with the password and TOTP secret from `.env.demo`, so the demo admin must have been created with
them (see [Run the demo](#run-the-demo)). The tests add their own service and booking, so run
`./scripts/demo.sh reset` afterwards.
