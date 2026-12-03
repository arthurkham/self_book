import { ApiErrorSchema, HealthSystemResponseSchema } from '@selfbook/contracts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { HealthService } from '../src/health/health.service';
import { QueueService } from '../src/queue/queue.service';
import { createTestApp as createApp } from './support/app';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';
import { type FakeSmtp, startFakeSmtp } from './support/smtp';

const UNREACHABLE_DB = 'postgres://nobody:nothing@127.0.0.1:1/none';

describe('health', () => {
  let db: TestDatabase;
  let smtp: FakeSmtp;
  const withSmtp = () => ({
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(smtp.port),
    MAIL_FROM: 'test@example.com',
  });

  beforeAll(async () => {
    db = await startTestDatabase();
    smtp = await startFakeSmtp();
  });

  afterAll(async () => {
    await smtp?.close();
    await db?.stop();
  });

  it('reports down while migrations are pending', async () => {
    const app = await createApp(db.url);
    try {
      const res = await request(app.getHttpServer()).get('/api/health/system');
      expect(res.status).toBe(503);
      expect(HealthSystemResponseSchema.parse(res.body)).toEqual({ status: 'down' });
    } finally {
      await app.close();
    }
  });

  it('reports ok after migrations, with btree_gist enabled', async () => {
    await migrateTestDatabase(db.url);
    const pool = new Pool({ connectionString: db.url });
    try {
      const ext = await pool.query(`SELECT 1 FROM pg_extension WHERE extname = 'btree_gist'`);
      expect(ext.rowCount).toBe(1);
    } finally {
      await pool.end();
    }

    const app = await createApp(db.url, { env: withSmtp() });
    try {
      // Startup waited for the job queue (ticket 15b): events can be enqueued from the first request.
      expect(app.get(QueueService).isReady).toBe(true);
      // The SMTP check runs in the background; the mailer is ok once it answers.
      await vi.waitFor(
        async () => {
          const res = await request(app.getHttpServer()).get('/api/health/system');
          expect(res.status).toBe(200);
          expect(HealthSystemResponseSchema.parse(res.body)).toEqual({ status: 'ok' });
          expect(res.headers['x-request-id']).toEqual(expect.any(String));
        },
        { timeout: 15_000, interval: 200 },
      );
    } finally {
      await app.close();
    }
  });

  it('cancels a hanging probe in the database and runs concurrent probes once (ticket 15b)', async () => {
    const app = await createApp(db.url);
    const pool = new Pool({ connectionString: db.url, max: 2 });
    const locker = await pool.connect();
    try {
      const health = app.get(HealthService);
      // Hold a lock the migration check has to wait for: the probe query hangs.
      await locker.query('BEGIN');
      await locker.query('LOCK TABLE drizzle.__drizzle_migrations IN ACCESS EXCLUSIVE MODE');

      const probes = Array.from({ length: 5 }, () => health.system());
      expect(new Set(probes).size).toBe(1);
      expect((await probes[0]!).modules.db).toBe('down');

      // PostgreSQL cancelled the hanging query itself (statement_timeout): its connection is free.
      await vi.waitFor(
        async () => {
          const { rows } = await pool.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE state = 'active' AND query LIKE '%max(created_at)%' AND pid <> pg_backend_pid()`,
          );
          expect(rows[0]!.n).toBe(0);
        },
        { timeout: 2_000, interval: 100 },
      );
    } finally {
      await locker.query('ROLLBACK').catch(() => undefined);
      locker.release();
      await pool.end();
    }
    try {
      expect((await app.get(HealthService).system()).modules.db).toBe('ok');
    } finally {
      await app.close();
    }
  });

  it('reports degraded (still 200) when email is not configured or SMTP is unreachable', async () => {
    for (const env of [{}, { ...withSmtp(), SMTP_PORT: '1' }]) {
      const app = await createApp(db.url, { env });
      try {
        const res = await request(app.getHttpServer()).get('/api/health/system');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ status: 'degraded' });
      } finally {
        await app.close();
      }
    }
  });

  it('reports down when the database is unreachable', async () => {
    const app = await createApp(UNREACHABLE_DB, { env: { QUEUE_START_WAIT_SECONDS: '0.5' } });
    try {
      const res = await request(app.getHttpServer()).get('/api/health/system');
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ status: 'down' });
      // The start wait ran out (ticket 15b): the API serves degraded, events are not enqueued.
      const queue = app.get(QueueService);
      expect(queue.isReady).toBe(false);
      await expect(queue.publishInTransaction({} as never, 'test.event', {})).resolves.toBe(false);
    } finally {
      await app.close();
    }
  });

  it('returns the unified error shape with a request id', async () => {
    const app = await createApp(db.url);
    try {
      const res = await request(app.getHttpServer()).get('/api/does-not-exist');
      expect(res.status).toBe(404);
      const body = ApiErrorSchema.parse(res.body);
      expect(body.error.code).toBe('NOT_FOUND');
      expect(body.error.requestId).toBe(res.headers['x-request-id']);
    } finally {
      await app.close();
    }
  });

  it('serves liveness without touching the database', async () => {
    const app = await createApp(UNREACHABLE_DB, { env: { QUEUE_START_WAIT_SECONDS: '0.5' } });
    try {
      const res = await request(app.getHttpServer()).get('/api/health/live');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'ok' });
    } finally {
      await app.close();
    }
  });
});
