# 22: CI/CD & deploy

**Milestone:** M2 — production (starts after the contract is signed)

**What to build:** Every pull request and every push to `dev` / `main` is checked automatically; a release is deployed with one command and rolls back by itself if the new version is unhealthy.

**Blocked by:** 21 (Production stack)

**Status:** ready-for-agent

- [ ] GitHub Actions: lint, typecheck, unit and integration tests (Testcontainers), tagged Playwright E2E suite — workflow written early, before M2 (`.github/workflows/ci.yml`, 2026-12-02); done once a push to GitHub runs green
- [ ] Images pushed to GHCR, tagged by version and SHA
- [x] `pnpm audit --audit-level=high` in CI; GitHub Actions pinned by commit SHA, weekly Dependabot PRs into `dev` (done early, 2026-12-03)
- [ ] Container images (Compose, Dockerfiles) pinned by digest with the production stack (ticket 21)
- [ ] Remaining moderate dev-only advisories: esbuild 0.18 (drizzle-kit via `@esbuild-kit`), glob 10 / minimatch 9 (Testcontainers' archiver, SWC CLI). On 2026-12-03 drizzle-kit 0.31.11, `@swc/cli` 0.8.2 and Testcontainers 12.2.2 are the latest releases and still pull them; forcing majors through overrides would risk breaking those tools. Upgrade when upstream fixes ship, then drop the `cross-spawn` override if no longer needed
- [ ] `deploy.sh` per spec §19: pre-deploy `pg_dump`, migrate step (skipped with `--rollback`), `up --wait` + `/api/health/system` polling for up to 60s, auto-rollback on failure, keep the last 3 images
- [ ] Auto-rollback verified by deploying a deliberately broken build
