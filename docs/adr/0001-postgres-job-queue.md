# ADR-0001: PostgreSQL job queue (pg-boss) instead of Redis + BullMQ

- Status: Accepted
- Date: 2026-11-26

## Context

The original R1 plan used Redis + BullMQ as the internal event bus and Redis as storage for rate limiting. In R1 the only asynchronous work is sending emails (`booking.created` notifications, password reset, security alerts). Sessions are already stored in PostgreSQL. The API runs as a single instance on a single VPS.

With BullMQ, a job is enqueued after the database transaction commits. A crash between commit and enqueue loses the event (e.g. a booking without a notification email) unless an outbox table is added.

## Decision

- Use **pg-boss** (job queue on PostgreSQL, `SKIP LOCKED`) for all background jobs and cross-module events.
- Enqueue jobs **inside the same transaction** as the state change that triggers them.
- Retries with exponential backoff (5 attempts for email).
- `@nestjs/throttler` uses its in-memory storage (single API instance). Counters reset on restart — acceptable.
- **No Redis in R1.**

## Consequences

- One container fewer in Docker Compose, one dependency fewer in health checks, backups and manuals.
- Event delivery is transactional by construction — no separate outbox needed.
- Queue load lands on PostgreSQL; negligible at single-salon scale.
- Rate limits are per-process; running multiple API instances would require shared storage.

## Revisit when

- More than one API instance is needed (shared rate-limit storage), or
- Job throughput or latency requirements exceed what PostgreSQL comfortably handles.

Re-introducing Redis/BullMQ then is a localized change behind the queue module's interface.
