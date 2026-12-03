# 23: Backups & monitoring

**Milestone:** M2 — production (starts after the contract is signed)

**What to build:** The database is backed up nightly, each dump is verified before upload, and the system is monitored from outside.

**Blocked by:** 21 (Production stack)

**Status:** ready-for-agent

- [ ] Nightly `pg_dump -Fc`, verified by restoring into a temporary database, then encrypted with `age` (public key only on the VPS) and uploaded to Backblaze B2 with a `writeFiles`-only key (spec §20)
- [ ] `backup_runs` records time, size, result and verified flag; email alert on failure
- [ ] B2 lifecycle: single prefix, 30 days
- [ ] Health modules `backup` (last verified backup > 26h → degraded) and `disk` (free < 10% → degraded); per-module details only for an authenticated admin (spec §17)
- [ ] UptimeRobot monitor on `/api/health/system` with email alerts
