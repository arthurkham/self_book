# 21: Production stack

**Milestone:** M2 — production (starts after the contract is signed)

**What to build:** The same application runs on a client VPS with real TLS, secrets from Infisical, error tracking and log rotation.

**Blocked by:** 16 (Demo package)

**Status:** ready-for-agent

- [ ] Production images (multi-stage builds) and production Compose file: only the HTTPS proxy is published; database credentials are required (no dev defaults); `COOKIE_SECURE` on (review of 2026-12-03, ticket 15b)
- [ ] Caddy with automatic TLS on the client domain, per-path CSP (strict for `/admin`, relaxed for the landing), maintenance page with 503 + `Retry-After` (spec §1, §19)
- [ ] Secrets injected from Infisical at runtime; no production secrets on disk (spec §14), including `ENCRYPTION_KEYS`
- [ ] `APP_PROFILE=production`; `BOOTSTRAP_ADMIN_TOTP_SECRET` is never set (the API refuses it outside `local` / `demo` / `e2e`), so the first admin goes through the first-login wizard (ticket 17)
- [ ] `SECURITY_ALERT_EMAIL` is required in production (optional elsewhere, [ADR-0005](../adr/0005-account-recovery-audit-and-alerts.md))
- [ ] Sentry in API and Next.js: EU region, `sendDefaultPii: false`, no-op without DSN (spec §16)
- [ ] Docker `json-file` log rotation; logs checked for absence of PII
