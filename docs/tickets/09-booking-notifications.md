# 09: Booking notifications

**Milestone:** M1 — local demo

**What to build:** After a guest books, the master receives an email; if the guest left an email, the guest receives a confirmation with an `.ics` attachment and a link to the confirmation page. In the demo both emails are visible in Mailpit.

**Blocked by:** 07 (Guest books a slot)

**Status:** done (verified on the Mac 2026-11-27)

- [x] pg-boss queue module (schema `pgboss`, started in the background with retries); the `booking.created` event is published in the same transaction as the booking (ADR-0001)
- [x] Mailer: nodemailer over SMTP, 10s timeout, 5 attempts with exponential backoff (spec §15); no `SMTP_HOST` = emails skipped with a warning
- [x] Master email (admin language, full details; to the login email by default or to the optional separate notification email from salon settings) and guest confirmation email (landing language, with `.ics`, Reply-To = salon email)
- [x] Health `mailer` module: SMTP `verify()` cached for 5 minutes + queue running + failed jobs → `degraded` (spec §17)
- [x] Tests: a rolled-back booking enqueues no job; a job is retried after an SMTP failure; recipients and content
