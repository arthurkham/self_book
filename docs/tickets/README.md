# Release 1 tickets

Tracer-bullet tickets for Release 1, derived from `docs/specs/release-1-mvp.md`. One file per ticket, numbered in dependency order (blockers first).

- **M1 — local demo** (01–16, incl. 14a, 15a and 15b): everything needed to show the product on the laptop.
- **M2 — production** (17–25): starts after the contract with the first client is signed.

Work the frontier: any ticket whose blockers are all done can start.

| #   | Ticket                                                                                  | Milestone | Blocked by      |
| --- | --------------------------------------------------------------------------------------- | --------- | --------------- |
| 01  | [Walking skeleton](01-walking-skeleton.md)                                              | M1        | —               |
| 02  | [Admin login](02-admin-login.md)                                                        | M1        | 01              |
| 03  | [Salon profile & landing theme](03-salon-profile-and-landing-theme.md)                  | M1        | 02              |
| 04  | [Services](04-services.md)                                                              | M1        | 03              |
| 05  | [Working hours, days off & time-block model](05-schedule-and-time-block-model.md)       | M1        | 03              |
| 06  | [Slot availability](06-slot-availability.md)                                            | M1        | 04, 05          |
| 07  | [Guest books a slot](07-guest-books-a-slot.md)                                          | M1        | 06              |
| 08  | [Anti-spam](08-anti-spam.md)                                                            | M1        | 07              |
| 09  | [Booking notifications](09-booking-notifications.md)                                    | M1        | 07              |
| 10  | [Admin calendar](10-admin-calendar.md)                                                  | M1        | 07              |
| 11  | [E2E: guest booking appears in the admin calendar](11-e2e-guest-booking-to-calendar.md) | M1        | 10              |
| 12  | [Clients](12-clients.md)                                                                | M1        | 07              |
| 13  | [Time blocks in the calendar](13-time-blocks-in-calendar.md)                            | M1        | 10              |
| 14  | [Manual booking](14-manual-booking.md)                                                  | M1        | 10, 12          |
| 14a | [Edit client](14a-edit-client.md)                                                       | M1        | 14              |
| 15  | [Move](15-move-and-resize.md)                                                           | M1        | 13, 14          |
| 15a | [Admin layout & IA pass](15a-admin-layout-pass.md)                                      | M1        | 14a, 15         |
| 15b | [Review fixes](15b-review-fixes.md)                                                     | M1        | 15a             |
| 16  | [Demo package](16-demo-package.md)                                                      | M1        | 08, 09, 11, 15b |
| 17  | [First-login hardening](17-first-login-hardening.md)                                    | M2        | 02              |
| 18  | [Account recovery & sessions](18-account-recovery-and-sessions.md)                      | M2        | 17, 09          |
| 19  | [Break-Glass CLI](19-break-glass-cli.md)                                                | M2        | 18              |
| 20  | [GDPR tools](20-gdpr-tools.md)                                                          | M2        | 12, 18          |
| 21  | [Production stack](21-production-stack.md)                                              | M2        | 16              |
| 22  | [CI/CD & deploy](22-ci-cd-and-deploy.md)                                                | M2        | 21              |
| 23  | [Backups & monitoring](23-backups-and-monitoring.md)                                    | M2        | 21              |
| 24  | [Manuals](24-manuals.md)                                                                | M2        | 19, 20, 22, 23  |
| 25  | [Go-live](25-go-live.md)                                                                | M2        | 24              |
