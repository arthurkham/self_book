# 01: Walking skeleton

**Milestone:** M1 — local demo

**What to build:** A developer runs one command on the laptop and the whole stack comes up: Caddy on `localhost` routes `/` to the web app and `/api` to the API (single origin). The landing placeholder page shows the API health status, fetched through a schema from the shared contracts package. Every later ticket extends this skeleton.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] pnpm workspaces with `apps/api` (NestJS), `apps/web` (Next.js App Router) and `packages/contracts`; shared TypeScript base config, ESLint and Prettier at the repo root (spec §18)
- [x] Docker Compose setup with Caddy (`localhost`, single-origin path routing), web, api, PostgreSQL and Mailpit (spec §0.1, §1)
- [x] Drizzle configured; migrations run as a separate step before the API starts; the first migration enables `btree_gist`
- [x] `GET /api/health/live` and `GET /api/health/system` with the `db` module (`SELECT 1` + all migrations applied) (spec §17)
- [x] pino JSON logs via nestjs-pino with `request_id` and PII redaction; one error response shape that includes `request_id` (spec §16)
- [x] At least one Zod schema in `packages/contracts` is used by both the API and the web app
- [x] A Testcontainers-based integration test for the health endpoint passes; one root command runs all test suites
- [x] README explains how to start the stack locally
