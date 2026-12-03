# 20: GDPR tools

**Milestone:** M2 — production (starts after the contract is signed)

**What to build:** The admin can anonymize a client and export a client's data as JSON to answer GDPR / RODO requests.

**Blocked by:** 12 (Clients), 18 (Account recovery & sessions)

**Status:** ready-for-agent

- [ ] Anonymize action in the client card with confirmation; irreversible; recorded in `audit_logs` (spec §12)
- [ ] Export of the client's data and bookings as a JSON download
- [ ] Anonymization also clears the booking snapshots `client_name` and `client_email`; the export includes them (ticket 15b)
- [ ] Tests: anonymized client keeps booking history without personal data
