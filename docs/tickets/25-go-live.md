# 25: Go-live

**Milestone:** M2 — production (starts after the contract is signed)

**What to build:** The first client's salon goes live on their own domain: the product is first shown there as a demo, then started with a clean database and handed over to the client.

**Blocked by:** 24 (Manuals)

**Status:** needs-human

- [ ] Deployed to the client VPS and domain with demo data for review
- [ ] Database recreated empty before go-live; SUPER_ADMIN bootstrapped from Infisical secrets (spec §0.1)
- [ ] The client completes first login (password change, TOTP, recovery codes)
- [ ] Backups and UptimeRobot active and verified
- [ ] Requires a signed contract; human-in-the-loop
