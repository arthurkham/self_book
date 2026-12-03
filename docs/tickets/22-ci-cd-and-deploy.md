# 22: CI/CD & deploy

**Milestone:** M2 — production (starts after the contract is signed)

**What to build:** Every pull request and every push to `dev` / `main` is checked automatically; a release is deployed with one command and rolls back by itself if the new version is unhealthy.

**Blocked by:** 21 (Production stack)

**Status:** ready-for-agent

- [ ] GitHub Actions: lint, typecheck, unit and integration tests (Testcontainers), tagged Playwright E2E suite — workflow written early, before M2 (`.github/workflows/ci.yml`, 2026-12-02); done once a push to GitHub runs green
- [ ] Images pushed to GHCR, tagged by version and SHA
- [ ] `pnpm audit` in CI; container images pinned by digest and GitHub Actions by commit SHA, updated through reviewed dependency PRs; upgrade drizzle-kit, SWC CLI and Testcontainers to clear the remaining moderate dev-only advisories, then drop the `cross-spawn` override if no longer needed (review of 2026-12-03, ticket 15b)
- [ ] `deploy.sh` per spec §19: pre-deploy `pg_dump`, migrate step (skipped with `--rollback`), `up --wait` + `/api/health/system` polling for up to 60s, auto-rollback on failure, keep the last 3 images
- [ ] Auto-rollback verified by deploying a deliberately broken build
