# 24: Manuals

**Milestone:** M2 — production (starts after the contract is signed)

**What to build:** Everything needed to operate, hand over and use the product is documented in English.

**Blocked by:** 19 (Break-Glass CLI), 20 (GDPR tools), 22 (CI/CD & deploy), 23 (Backups & monitoring)

**Status:** ready-for-agent

- [ ] The nine manuals from spec §21 in `docs/manuals/`
- [ ] Admin guide "First login and two-factor login": the wizard, authenticator apps, keeping the recovery codes, what to do after losing the phone (tickets 17–19)
- [ ] Security audit: events are kept 90 days in the database; copies in backups expire with the backup retention (spec §2.5)
- [ ] Each manual describes the implemented behaviour, not plans
